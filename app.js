(() => {
  "use strict";

  const STORAGE_KEY = "flipklock_state_v1";
  const SC_MIN = 50;
  const SC_MAX = 100;
  const BR_MIN = 50;
  const BR_MAX = 100;
  const HOVER_TIMEOUT_MS = 3000;
  const MS_RENDER_INTERVAL_MS = 33;

  const DEFAULT_STATE = {
    mode: "clock", // "clock" | "timer" | "stopwatch"
    tf: 0, // 0: 1-12 AM/PM, 1: 00-23, 2: 0-23, 3: 01-12 AM/PM
    bg: true, // Show Flaps
    sc: 100, // Scale %
    br: 100, // Brightness %
    showSeconds: false,
    showDate: false,
    sound: true,
    autoLandscape: false,
    autoFullscreen: false,
    pinned: false,
    timerDurationSec: 300,
    timerShowHours: false,
    swShowHours: false,
    customPresets: [],
    musicTrackId: null,
    musicVolume: 45,
    musicAutoplayNext: true,
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_STATE };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_STATE,
        ...parsed,
        tf: [0, 1, 2, 3].includes(Number(parsed.tf)) ? Number(parsed.tf) : 0,
        sc: clamp(Number(parsed.sc ?? DEFAULT_STATE.sc), SC_MIN, SC_MAX),
        br: clamp(Number(parsed.br ?? DEFAULT_STATE.br), BR_MIN, BR_MAX),
        timerDurationSec: Math.max(1, Number(parsed.timerDurationSec || 300)),
        customPresets: Array.isArray(parsed.customPresets) ? parsed.customPresets : [],
        musicVolume: clamp(Number(parsed.musicVolume ?? DEFAULT_STATE.musicVolume), 0, 100),
      };
    } catch {
      return { ...DEFAULT_STATE };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }

  function clamp(val, min, max) {
    return Number.isNaN(val) ? min : Math.max(min, Math.min(max, val));
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function formatDurationLabel(totalSec) {
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const parts = [];
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    if (s > 0 || parts.length === 0) parts.push(`${s}s`);
    return parts.join(" ");
  }

  function formatMsCompact(ms) {
    const totalCs = Math.floor(Math.max(0, ms) / 10);
    const cs = totalCs % 100;
    const totalSec = Math.floor(totalCs / 100);
    const s = totalSec % 60;
    const totalMin = Math.floor(totalSec / 60);
    const m = totalMin % 60;
    const h = Math.floor(totalMin / 60);
    if (h > 0) {
      return `${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`;
    }
    return `${pad2(m)}:${pad2(s)}.${pad2(cs)}`;
  }

  // =========================================================
  // Shared Web Audio Context (SFX + Built-in Ambient Music)
  // =========================================================
  let audioCtx = null;

  function getAudioContext(forceCreate = false) {
    if (!audioCtx && forceCreate) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playFlipClick() {
    if (!state.sound) return;
    const ctx = getAudioContext(true);
    if (!ctx || ctx.state !== "running") return;

    const now = ctx.currentTime;
    const duration = 0.018;
    const bufferSize = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1100, now);
    filter.Q.setValueAtTime(1.4, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    noise.start(now);
  }

  function playTimerChime() {
    if (!state.sound) return;
    const ctx = getAudioContext(true);
    if (!ctx) return;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const t = now + idx * 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.9);
    });
  }

  // =========================================================
  // Background Music Engine (User Audio Files in IndexedDB)
  // =========================================================
  const MUSIC_DB_NAME = "flipklock_music_db";
  const MUSIC_STORE = "tracks";

  function openMusicDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(MUSIC_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MUSIC_STORE)) {
          db.createObjectStore(MUSIC_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbGetAllTracks() {
    try {
      const db = await openMusicDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(MUSIC_STORE, "readonly");
        const req = tx.objectStore(MUSIC_STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  async function dbSaveTrack(record) {
    try {
      const db = await openMusicDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MUSIC_STORE, "readwrite");
        tx.objectStore(MUSIC_STORE).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore if IndexedDB blocked
    }
  }

  async function dbDeleteTrack(id) {
    try {
      const db = await openMusicDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MUSIC_STORE, "readwrite");
        tx.objectStore(MUSIC_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  }

  class BackgroundMusicPlayer {
    constructor() {
      this.userTracks = [];
      this.playing = false;
      this.audioEl = new Audio();
      this.audioEl.preload = "auto";

      this.audioEl.addEventListener("ended", () => {
        if (!this.playing) return;
        if (state.musicAutoplayNext && this.userTracks.length > 1) {
          this.next();
        } else {
          this.audioEl.currentTime = 0;
          this.audioEl.play().catch(() => {});
        }
      });
    }

    getAllTracks() {
      return this.userTracks;
    }

    getCurrentTrack() {
      if (this.userTracks.length === 0) return null;
      return this.userTracks.find((t) => t.id === state.musicTrackId) || this.userTracks[0];
    }

    async loadUserTracks() {
      const rows = await dbGetAllTracks();
      this.userTracks = rows.map((r) => ({
        id: r.id,
        title: r.title,
        url: URL.createObjectURL(r.blob),
      }));
      if (!this.userTracks.some((t) => t.id === state.musicTrackId)) {
        state.musicTrackId = this.userTracks[0]?.id || null;
        saveState();
      }
      renderMusicUI();
    }

    async addFiles(fileList) {
      let lastAddedId = null;
      for (const file of fileList) {
        if (!file.type.startsWith("audio/") && !/\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i.test(file.name)) {
          continue;
        }
        const id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const title = file.name.replace(/\.[^/.]+$/, "");
        await dbSaveTrack({ id, title, blob: file });
        this.userTracks.push({
          id,
          title,
          url: URL.createObjectURL(file),
        });
        lastAddedId = id;
      }
      if (lastAddedId) {
        this.selectTrack(lastAddedId, true);
      } else {
        renderMusicUI();
      }
    }

    async removeUserTrack(id) {
      const idx = this.userTracks.findIndex((t) => t.id === id);
      if (idx === -1) return;
      const [removed] = this.userTracks.splice(idx, 1);
      if (removed.url) URL.revokeObjectURL(removed.url);
      await dbDeleteTrack(id);

      if (state.musicTrackId === id) {
        const wasPlaying = this.playing;
        this.stop();
        state.musicTrackId = this.userTracks[0]?.id || null;
        saveState();
        if (wasPlaying && state.musicTrackId) this.play();
      }
      renderMusicUI();
    }

    applyVolume() {
      this.audioEl.volume = clamp(state.musicVolume, 0, 100) / 100;
    }

    stop() {
      this.playing = false;
      this.audioEl.pause();
      renderMusicUI();
    }

    play() {
      const track = this.getCurrentTrack();
      if (!track) return;
      state.musicTrackId = track.id;
      saveState();

      this.audioEl.pause();
      this.playing = true;

      if (this.audioEl.src !== track.url) {
        this.audioEl.src = track.url;
      }
      this.audioEl.loop = !(state.musicAutoplayNext && this.userTracks.length > 1);
      this.applyVolume();
      this.audioEl.play().catch(() => {
        this.playing = false;
        renderMusicUI();
      });

      renderMusicUI();
    }

    toggle() {
      if (this.userTracks.length === 0) return;
      if (this.playing) this.stop();
      else this.play();
    }

    selectTrack(id, autoStart = true) {
      state.musicTrackId = id;
      saveState();
      if (autoStart || this.playing) {
        this.play();
      } else {
        renderMusicUI();
      }
    }

    next() {
      const all = this.getAllTracks();
      if (all.length === 0) return;
      const idx = all.findIndex((t) => t.id === state.musicTrackId);
      const nextTrack = all[(idx + 1) % all.length];
      this.selectTrack(nextTrack.id, true);
    }

    prev() {
      const all = this.getAllTracks();
      if (all.length === 0) return;
      const idx = all.findIndex((t) => t.id === state.musicTrackId);
      const prevTrack = all[(idx - 1 + all.length) % all.length];
      this.selectTrack(prevTrack.id, true);
    }
  }

  // =========================================================
  // Unified FlipCard Engine (Split-Flap Physics)
  // =========================================================
  class FlipCard {
    constructor(el, index) {
      this.el = el;
      this.index = index;

      this.el.querySelectorAll(".flip").forEach((half) => {
        const clone = half.cloneNode(true);
        clone.classList.add("clone");
        this.el.appendChild(clone);
      });

      this.topOrg = this.el.querySelector(".flip.top:not(.clone)");
      this.bottomOrg = this.el.querySelector(".flip.bottom:not(.clone)");
      this.topClone = this.el.querySelector(".flip.top.clone");
      this.bottomClone = this.el.querySelector(".flip.bottom.clone");

      this.allFlips = [this.topOrg, this.bottomOrg, this.topClone, this.bottomClone];

      this.currentKey = null;
      this.currentSpec = null;
      this.locked = false;
      this.pendingSpec = null;

      this.bindEvents();
    }

    bindEvents() {
      this.topClone.addEventListener("animationstart", () => {
        this.locked = true;
      });

      this.topClone.addEventListener("animationend", () => {
        this.topClone.classList.remove("act", "transform");
        if (this.currentSpec) {
          this.applySpecToFlap(this.topClone, this.currentSpec);
        }
        this.bottomClone.classList.add("act", "transform");
      });

      this.topOrg.addEventListener("animationend", () => {
        this.topOrg.classList.remove("fadein");
      });

      this.bottomClone.addEventListener("animationend", () => {
        this.bottomClone.classList.remove("act", "transform");
        if (this.currentSpec) {
          this.applySpecToFlap(this.bottomOrg, this.currentSpec);
        }
        this.el.classList.remove("flipping");
        this.locked = false;
        syncWillChange();

        if (this.pendingSpec) {
          const next = this.pendingSpec;
          this.pendingSpec = null;
          this.setDisplay(next, false);
        }
      });

      this.bottomOrg.addEventListener("animationend", () => {
        if (this.bottomOrg.classList.contains("fadeout1")) {
          this.bottomOrg.classList.remove("fadeout1");
          this.bottomOrg.classList.add("fadeout2");
        } else {
          this.bottomOrg.classList.remove("fadeout2");
        }
      });
    }

    applySpecToFlap(flap, spec) {
      flap.classList.toggle("tf0", Boolean(spec.showAmPm));
      flap.classList.toggle("pm", Boolean(spec.showAmPm && spec.isPm));
      flap.classList.toggle("one", Boolean(spec.isOne));
      flap.classList.toggle("eleven", Boolean(spec.isEleven));
      flap.classList.toggle("justeleven", Boolean(spec.isJustEleven));
      const span = flap.querySelector("span");
      if (span.textContent !== spec.text) {
        span.textContent = spec.text;
      }
    }

    setDisplay(spec, immediate = false) {
      const key = `${spec.text}|${spec.showAmPm ? 1 : 0}|${spec.isPm ? 1 : 0}|${spec.isOne ? 1 : 0}|${spec.isEleven ? 1 : 0}|${spec.isJustEleven ? 1 : 0}`;
      if (key === this.currentKey && !immediate) return;

      if (immediate || this.currentKey === null) {
        this.pendingSpec = null;
        this.locked = false;
        this.el.classList.remove("flipping");
        this.currentKey = key;
        this.currentSpec = spec;
        this.allFlips.forEach((f) => {
          f.classList.remove("act", "transform", "fadein", "fadeout1", "fadeout2");
          this.applySpecToFlap(f, spec);
        });
        return;
      }

      if (this.locked) {
        this.pendingSpec = spec;
        return;
      }

      this.currentKey = key;
      this.currentSpec = spec;

      mainContentArea.classList.remove("stop");
      document.body.classList.add("willchange");
      this.el.classList.add("flipping");

      this.topClone.classList.add("act", "transform");

      this.applySpecToFlap(this.topOrg, spec);
      this.topOrg.classList.remove("fadein");
      void this.topOrg.offsetWidth;
      this.topOrg.classList.add("fadein");

      this.applySpecToFlap(this.bottomClone, spec);

      this.bottomOrg.classList.remove("fadeout1", "fadeout2");
      void this.bottomOrg.offsetWidth;
      this.bottomOrg.classList.add("fadeout1");

      playFlipClick();
    }
  }

  function makeNumSpec(num, { pad = true, showAmPm = false, isPm = false } = {}) {
    const text = pad ? pad2(num) : String(num);
    const isOne = !pad && num === 1;
    const isJustEleven = text === "11";
    const isEleven = text.length === 2 && text.endsWith("1");
    return { text, showAmPm, isPm, isOne, isEleven, isJustEleven };
  }

  // =========================================================
  // State & DOM References
  // =========================================================
  const state = loadState();
  const musicPlayer = new BackgroundMusicPlayer();

  const mainContent = document.getElementById("main-content");
  const mainContentArea = document.getElementById("main-content-area");
  const loaderEl = document.getElementById("loader");
  const statusPill = document.getElementById("status-pill");
  const swMsCard = document.getElementById("sw-ms-card");
  const swMsTopSpan = swMsCard.querySelector(".ms-half.top span");
  const swMsBottomSpan = swMsCard.querySelector(".ms-half.bottom span");
  const timerProgressTrack = document.getElementById("timer-progress-track");
  const timerProgressBar = document.getElementById("timer-progress-bar");

  const tfBtn = document.getElementById("tf-btn");
  const tfContainer = document.getElementById("tf-container");
  const hourFormatPopover = document.getElementById("hour-format-popover");
  const hourFormatCloseBtn = document.getElementById("hour-format-close");
  const hourFormatOptions = document.querySelectorAll("#hour-format-list .option-item");
  const bgCheckbox = document.getElementById("bg");
  const soundCheckbox = document.getElementById("sound-checkbox");
  const autoLandscapeCheckbox = document.getElementById("auto-landscape-checkbox");
  const autoFullscreenCheckbox = document.getElementById("auto-fullscreen-checkbox");
  const scaleInput = document.getElementById("scale");
  const scaleValEl = document.getElementById("scale-val");
  const brightnessInput = document.getElementById("brightness");
  const brightnessValEl = document.getElementById("brightness-val");

  const toggleSecondsBtn = document.getElementById("toggle-seconds");
  const toggleDateBtn = document.getElementById("toggle-date");
  const toggleMusicBtn = document.getElementById("toggle-music-btn");
  const musicActiveDot = document.getElementById("music-active-dot");
  const toggleSettingsBtn = document.getElementById("toggle-settings-btn");
  const appearancePopover = document.getElementById("appearance-popover");
  const appearanceCloseBtn = document.getElementById("appearance-close-btn");
  const togglePinBtn = document.getElementById("toggle-pin");
  const installPwaBtn = document.getElementById("install-pwa-btn");
  const installStatusText = document.getElementById("install-status-text");
  const toggleFullscreenBtn = document.getElementById("toggle-fullscreen");

  const timerPopover = document.getElementById("timer-popover");
  const timerToggleBtn = document.getElementById("timer-toggle-btn");
  const timerToggleLabel = document.getElementById("timer-toggle-label");
  const timerResetBtn = document.getElementById("timer-reset-btn");
  const timerSetBtn = document.getElementById("timer-set-btn");
  const timerHoursBtn = document.getElementById("timer-hours-btn");
  const timerInputH = document.getElementById("timer-input-h");
  const timerInputM = document.getElementById("timer-input-m");
  const timerInputS = document.getElementById("timer-input-s");
  const presetLabelInput = document.getElementById("preset-label-input");
  const presetAddBtn = document.getElementById("preset-add-btn");
  const customPresetsWrap = document.getElementById("custom-presets-wrap");
  const customPresetsRow = document.getElementById("custom-presets-row");

  const lapsPanel = document.getElementById("laps-panel");
  const lapsListEl = document.getElementById("laps-list");
  const lapsEmptyEl = document.getElementById("laps-empty");
  const lapsCountBadge = document.getElementById("laps-count-badge");
  const swToggleBtn = document.getElementById("sw-toggle-btn");
  const swToggleLabel = document.getElementById("sw-toggle-label");
  const swLapBtn = document.getElementById("sw-lap-btn");
  const swResetBtn = document.getElementById("sw-reset-btn");
  const swLapsDrawerBtn = document.getElementById("sw-laps-drawer-btn");
  const swHoursBtn = document.getElementById("sw-hours-btn");

  const musicPopover = document.getElementById("music-popover");
  const musicCurrentTitle = document.getElementById("music-current-title");
  const musicCurrentMeta = document.getElementById("music-current-meta");
  const musicPrevBtn = document.getElementById("music-prev-btn");
  const musicPlayBtn = document.getElementById("music-play-btn");
  const musicNextBtn = document.getElementById("music-next-btn");
  const musicAddBtn = document.getElementById("music-add-btn");
  const musicFileInput = document.getElementById("music-file-input");
  const musicVolumeInput = document.getElementById("music-volume");
  const musicVolumeVal = document.getElementById("music-volume-val");
  const musicAutoplayInput = document.getElementById("music-autoplay");
  const musicTrackList = document.getElementById("music-track-list");

  const cards = [
    new FlipCard(document.getElementById("card-0"), 0),
    new FlipCard(document.getElementById("card-1"), 1),
    new FlipCard(document.getElementById("card-2"), 2),
  ];

  const timerRuntime = {
    durationMs: state.timerDurationSec * 1000,
    remainingMs: state.timerDurationSec * 1000,
    running: false,
    endAt: 0,
    finished: false,
  };

  const swRuntime = {
    elapsedMs: 0,
    running: false,
    startedAt: 0,
    laps: [],
    lastLapTotalMs: 0,
    lastCsStr: "00",
    lastMsRenderAt: 0,
  };

  let osp = 1;
  let currentCardCount = 2;
  let currentShowMs = false;
  let hoverTimer = null;
  let lastPointerX = -1;
  let lastPointerY = -1;
  let deferredInstallPrompt = null;

  function syncWillChange() {
    if (!cards.some((c) => c.locked)) {
      document.body.classList.remove("willchange");
    }
  }

  // =========================================================
  // Responsive Scaling (+ MS card)
  // =========================================================
  function updateLayoutScale() {
    const vw = document.body.clientWidth || window.innerWidth;
    const vh = document.body.clientHeight || window.innerHeight;
    const isPortrait = vw < vh;
    const forceLandscape = Boolean(state.autoLandscape && isPortrait);
    document.body.classList.toggle("portrait", isPortrait && !state.autoLandscape);
    document.body.classList.toggle("force-landscape", forceLandscape);

    const longBase = (currentCardCount === 3 ? 2000 : 1350) + (currentShowMs ? 210 : 0);
    const shortBase = 700;
    const longSide = Math.max(vw, vh);
    const shortSide = Math.min(vw, vh);
    osp = Math.min(shortSide / shortBase, longSide / longBase);
    applyScale();
  }

  function applyLandscapeOrientation() {
    if (state.autoLandscape) {
      try {
        screen.orientation?.lock?.("landscape")?.catch?.(() => {});
      } catch {}
    } else {
      try {
        screen.orientation?.unlock?.();
      } catch {}
    }
    updateLayoutScale();
  }

  function setStageGeometry(cardCount, showMs) {
    if (currentCardCount === cardCount && currentShowMs === showMs) return;
    currentCardCount = cardCount;
    currentShowMs = showMs;
    mainContent.setAttribute("data-cards", String(cardCount));
    mainContent.setAttribute("data-ms", showMs ? "1" : "0");
    swMsCard.classList.toggle("hidden", !showMs);
    updateLayoutScale();
  }

  function applyScale() {
    if (Number(scaleInput.value) !== state.sc) scaleInput.value = state.sc;
    scaleValEl.textContent = `${Math.round(state.sc)}%`;
    document.documentElement.style.setProperty("--s", String((state.sc / 100) * osp));
  }

  function applyBrightness() {
    if (Number(brightnessInput.value) !== state.br) brightnessInput.value = state.br;
    brightnessValEl.textContent = `${Math.round(state.br)}%`;
    mainContentArea.style.filter = state.br < 100 ? `brightness(${state.br}%)` : "";
  }

  // =========================================================
  // Mode Rendering
  // =========================================================
  function renderClock(immediate = false) {
    const now = new Date();
    const rawH = now.getHours();
    const m = now.getMinutes();
    const s = now.getSeconds();

    let displayH = rawH;
    let padH = true;
    let showAmPm = false;
    let isPm = false;

    if (state.tf === 0 || state.tf === 3) {
      showAmPm = true;
      isPm = rawH >= 12;
      displayH = rawH % 12;
      if (displayH === 0) displayH = 12;
      padH = state.tf === 3;
    } else if (state.tf === 1) {
      padH = true;
    } else {
      padH = false;
    }

    const cardCount = state.showSeconds ? 3 : 2;
    setStageGeometry(cardCount, false);

    cards[0].setDisplay(makeNumSpec(displayH, { pad: padH, showAmPm, isPm }), immediate);
    cards[1].setDisplay(makeNumSpec(m, { pad: true }), immediate);
    if (state.showSeconds) {
      cards[2].setDisplay(makeNumSpec(s, { pad: true }), immediate);
    }

    if (state.showDate) {
      statusPill.textContent = now.toLocaleDateString(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
      });
      statusPill.classList.remove("hidden");
    } else {
      statusPill.classList.add("hidden");
    }

    timerProgressTrack.classList.add("hidden");
    document.body.classList.remove("timer-finished", "timer-editable");
    document.title = "Flipklock - Flip Clock";
  }

  function getTimerRemainingMs() {
    if (timerRuntime.running) {
      return Math.max(0, timerRuntime.endAt - performance.now());
    }
    return timerRuntime.remainingMs;
  }

  function renderTimer(immediate = false) {
    const remMs = getTimerRemainingMs();
    if (timerRuntime.running && remMs <= 0) {
      timerRuntime.running = false;
      timerRuntime.remainingMs = 0;
      timerRuntime.finished = true;
      updateTimerButtons();
      playTimerChime();
      wakeHoverHud();
    }

    const totalSec = Math.ceil(remMs / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;

    const showThree = state.timerShowHours || h > 0;
    setStageGeometry(showThree ? 3 : 2, false);

    if (showThree) {
      cards[0].setDisplay(makeNumSpec(h, { pad: true }), immediate);
      cards[1].setDisplay(makeNumSpec(m, { pad: true }), immediate);
      cards[2].setDisplay(makeNumSpec(s, { pad: true }), immediate);
    } else {
      cards[0].setDisplay(makeNumSpec(m, { pad: true }), immediate);
      cards[1].setDisplay(makeNumSpec(s, { pad: true }), immediate);
    }

    timerProgressTrack.classList.remove("hidden");
    const pct =
      timerRuntime.durationMs > 0
        ? Math.min(100, Math.max(0, ((timerRuntime.durationMs - remMs) / timerRuntime.durationMs) * 100))
        : 0;
    timerProgressBar.style.width = `${pct}%`;

    document.body.classList.toggle("timer-finished", timerRuntime.finished);

    if (timerRuntime.finished) {
      statusPill.textContent = "Timer Finished";
      statusPill.classList.remove("hidden");
      document.title = "Time's Up! - Flipklock Timer";
    } else if (timerRuntime.running) {
      statusPill.classList.add("hidden");
      document.title = `${showThree ? `${pad2(h)}:` : ""}${pad2(m)}:${pad2(s)} - Flipklock Timer`;
    } else {
      const paused = remMs < timerRuntime.durationMs && remMs > 0;
      statusPill.textContent = paused ? "Timer Paused" : "Timer Ready";
      statusPill.classList.remove("hidden");
      document.title = "Flipklock - Timer";
    }
  }

  function getStopwatchElapsedMs() {
    if (swRuntime.running) {
      return swRuntime.elapsedMs + (performance.now() - swRuntime.startedAt);
    }
    return swRuntime.elapsedMs;
  }

  function renderStopwatch(immediate = false) {
    const elapsedMs = getStopwatchElapsedMs();
    const totalSec = Math.floor(elapsedMs / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const csStr = pad2(Math.floor((elapsedMs % 1000) / 10));

    const showThree = state.swShowHours || h > 0;
    setStageGeometry(showThree ? 3 : 2, true);

    if (showThree) {
      cards[0].setDisplay(makeNumSpec(h, { pad: true }), immediate);
      cards[1].setDisplay(makeNumSpec(m, { pad: true }), immediate);
      cards[2].setDisplay(makeNumSpec(s, { pad: true }), immediate);
    } else {
      cards[0].setDisplay(makeNumSpec(m, { pad: true }), immediate);
      cards[1].setDisplay(makeNumSpec(s, { pad: true }), immediate);
    }

    const nowPerf = performance.now();
    const shouldUpdateMs =
      immediate ||
      !swRuntime.running ||
      nowPerf - swRuntime.lastMsRenderAt >= MS_RENDER_INTERVAL_MS;

    if (shouldUpdateMs && (csStr !== swRuntime.lastCsStr || immediate)) {
      swRuntime.lastCsStr = csStr;
      swRuntime.lastMsRenderAt = nowPerf;
      swMsTopSpan.textContent = csStr;
      swMsBottomSpan.textContent = csStr;
    }

    timerProgressTrack.classList.add("hidden");
    document.body.classList.remove("timer-finished", "timer-editable");

    if (swRuntime.running) {
      statusPill.classList.add("hidden");
      document.title = `${showThree ? `${pad2(h)}:` : ""}${pad2(m)}:${pad2(s)} - Flipklock Stopwatch`;
    } else if (elapsedMs > 0) {
      statusPill.textContent = "Stopwatch Paused";
      statusPill.classList.remove("hidden");
      document.title = "Flipklock - Stopwatch";
    } else {
      statusPill.textContent = "Stopwatch Ready";
      statusPill.classList.remove("hidden");
      document.title = "Flipklock - Stopwatch";
    }
  }

  function renderCurrentMode(immediate = false) {
    if (state.mode === "clock") renderClock(immediate);
    else if (state.mode === "timer") renderTimer(immediate);
    else renderStopwatch(immediate);
  }

  function tickLoop() {
    renderCurrentMode(false);
    requestAnimationFrame(tickLoop);
  }

  // =========================================================
  // Mode Switching, Custom Presets, Laps & Music UI
  // =========================================================
  function switchMode(newMode) {
    if (!["clock", "timer", "stopwatch"].includes(newMode)) return;
    state.mode = newMode;
    saveState();

    document.body.setAttribute("data-mode", newMode);
    document.querySelectorAll("#mode-switch .seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === newMode);
    });

    document.querySelectorAll(".mode-group").forEach((el) => {
      el.classList.toggle("hidden", !el.classList.contains(`mode-${newMode}`));
    });

    closePopovers();
    mainContentArea.classList.add("stop");
    renderCurrentMode(true);
    updateLayoutScale();
  }

  function updateTimerButtons() {
    const playIcon = timerToggleBtn.querySelector(".icon-play");
    const pauseIcon = timerToggleBtn.querySelector(".icon-pause");
    playIcon.classList.toggle("hidden", timerRuntime.running);
    pauseIcon.classList.toggle("hidden", !timerRuntime.running);
    timerToggleLabel.textContent = timerRuntime.running
      ? "Pause"
      : timerRuntime.remainingMs < timerRuntime.durationMs && timerRuntime.remainingMs > 0
        ? "Resume"
        : "Start";
    timerHoursBtn.setAttribute("aria-pressed", String(state.timerShowHours));
  }

  function toggleTimer() {
    if (state.sound) getAudioContext(true);
    if (timerRuntime.running) {
      timerRuntime.remainingMs = getTimerRemainingMs();
      timerRuntime.running = false;
    } else {
      if (timerRuntime.remainingMs <= 0 || timerRuntime.finished) {
        timerRuntime.remainingMs = timerRuntime.durationMs;
        timerRuntime.finished = false;
      }
      timerRuntime.endAt = performance.now() + timerRuntime.remainingMs;
      timerRuntime.running = true;
      closePopovers();
    }
    updateTimerButtons();
    renderTimer(false);
  }

  function resetTimer() {
    timerRuntime.running = false;
    timerRuntime.finished = false;
    timerRuntime.remainingMs = timerRuntime.durationMs;
    updateTimerButtons();
    renderTimer(true);
  }

  function setTimerDurationSeconds(totalSec) {
    const safeSec = Math.max(1, Math.min(99 * 3600 + 3599, Math.floor(totalSec)));
    state.timerDurationSec = safeSec;
    saveState();

    timerRuntime.durationMs = safeSec * 1000;
    timerRuntime.remainingMs = timerRuntime.durationMs;
    timerRuntime.running = false;
    timerRuntime.finished = false;

    syncTimerInputsFromDuration();
    updateTimerButtons();
    renderTimer(true);
  }

  function syncTimerInputsFromDuration() {
    const sec = state.timerDurationSec;
    timerInputH.value = Math.floor(sec / 3600);
    timerInputM.value = Math.floor((sec % 3600) / 60);
    timerInputS.value = sec % 60;
  }

  function getTimerInputTotalSeconds() {
    const h = clamp(parseInt(timerInputH.value || "0", 10), 0, 99);
    const m = clamp(parseInt(timerInputM.value || "0", 10), 0, 59);
    const s = clamp(parseInt(timerInputS.value || "0", 10), 0, 59);
    return h * 3600 + m * 60 + s;
  }

  function renderCustomPresets() {
    customPresetsRow.innerHTML = "";
    const presets = state.customPresets || [];
    customPresetsWrap.classList.toggle("hidden", presets.length === 0);

    for (const p of presets) {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "preset-chip";
      chip.dataset.seconds = String(p.seconds);

      const textSpan = document.createElement("span");
      const timeTag = formatDurationLabel(p.seconds);
      textSpan.textContent = p.label ? `${p.label} (${timeTag})` : timeTag;

      const delBtn = document.createElement("span");
      delBtn.className = "chip-del";
      delBtn.title = "Remove preset";
      delBtn.setAttribute("aria-label", `Remove ${textSpan.textContent}`);
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.customPresets = state.customPresets.filter((item) => item.id !== p.id);
        saveState();
        renderCustomPresets();
      });

      chip.appendChild(textSpan);
      chip.appendChild(delBtn);
      chip.addEventListener("click", () => {
        setTimerDurationSeconds(p.seconds);
        closePopovers();
      });
      customPresetsRow.appendChild(chip);
    }
  }

  function updateStopwatchButtons() {
    const playIcon = swToggleBtn.querySelector(".icon-play");
    const pauseIcon = swToggleBtn.querySelector(".icon-pause");
    playIcon.classList.toggle("hidden", swRuntime.running);
    pauseIcon.classList.toggle("hidden", !swRuntime.running);
    swToggleLabel.textContent = swRuntime.running ? "Pause" : swRuntime.elapsedMs > 0 ? "Resume" : "Start";
    swLapBtn.disabled = !swRuntime.running;
    swHoursBtn.setAttribute("aria-pressed", String(state.swShowHours));
    lapsCountBadge.textContent = String(swRuntime.laps.length);
  }

  function toggleStopwatch() {
    if (state.sound) getAudioContext(true);
    if (swRuntime.running) {
      swRuntime.elapsedMs = getStopwatchElapsedMs();
      swRuntime.running = false;
    } else {
      swRuntime.startedAt = performance.now();
      swRuntime.running = true;
    }
    updateStopwatchButtons();
    renderStopwatch(false);
  }

  function resetStopwatch() {
    swRuntime.running = false;
    swRuntime.elapsedMs = 0;
    swRuntime.startedAt = 0;
    swRuntime.laps = [];
    swRuntime.lastLapTotalMs = 0;
    updateStopwatchButtons();
    renderLapsList();
    renderStopwatch(true);
  }

  function recordLap() {
    if (!swRuntime.running) return;
    const totalMs = getStopwatchElapsedMs();
    const splitMs = totalMs - swRuntime.lastLapTotalMs;
    swRuntime.lastLapTotalMs = totalMs;
    swRuntime.laps.unshift({
      num: swRuntime.laps.length + 1,
      splitMs,
      totalMs,
    });
    updateStopwatchButtons();
    renderLapsList();
  }

  function renderLapsList() {
    lapsListEl.innerHTML = "";
    const laps = swRuntime.laps;
    lapsEmptyEl.classList.toggle("hidden", laps.length > 0);
    if (laps.length === 0) return;

    let minSplit = Infinity;
    let maxSplit = -Infinity;
    if (laps.length >= 2) {
      for (const lap of laps) {
        if (lap.splitMs < minSplit) minSplit = lap.splitMs;
        if (lap.splitMs > maxSplit) maxSplit = lap.splitMs;
      }
    }

    for (const lap of laps) {
      const li = document.createElement("li");
      if (laps.length >= 2 && minSplit !== maxSplit) {
        if (lap.splitMs === minSplit) li.classList.add("lap-best");
        else if (lap.splitMs === maxSplit) li.classList.add("lap-worst");
      }
      li.innerHTML = `
        <span class="lap-num">#${pad2(lap.num)}</span>
        <span class="lap-split">+${formatMsCompact(lap.splitMs)}</span>
        <span class="lap-total">${formatMsCompact(lap.totalMs)}</span>
      `;
      lapsListEl.appendChild(li);
    }
  }

  function renderMusicUI() {
    const current = musicPlayer.getCurrentTrack();
    const tracks = musicPlayer.getAllTracks();
    const hasTracks = tracks.length > 0;

    musicPrevBtn.disabled = !hasTracks;
    musicPlayBtn.disabled = !hasTracks;
    musicNextBtn.disabled = !hasTracks;

    if (!hasTracks) {
      musicCurrentTitle.textContent = "No music added";
      musicCurrentMeta.textContent = "Click + Add Files to add audio";
    } else {
      musicCurrentTitle.textContent = current.title;
      musicCurrentMeta.textContent = musicPlayer.playing ? "Playing" : "Paused";
    }

    musicPlayBtn.querySelector(".icon-play").classList.toggle("hidden", musicPlayer.playing);
    musicPlayBtn.querySelector(".icon-pause").classList.toggle("hidden", !musicPlayer.playing);
    musicActiveDot.classList.toggle("hidden", !musicPlayer.playing);

    musicVolumeInput.value = String(state.musicVolume);
    musicVolumeVal.textContent = `${Math.round(state.musicVolume)}%`;
    musicAutoplayInput.checked = Boolean(state.musicAutoplayNext);

    musicTrackList.innerHTML = "";
    if (!hasTracks) {
      const empty = document.createElement("li");
      empty.className = "music-empty";
      empty.textContent = "No audio files added yet. Use + Add Files above.";
      musicTrackList.appendChild(empty);
      return;
    }

    for (const track of tracks) {
      const li = document.createElement("li");
      li.className = "music-track-item" + (current && track.id === current.id ? " active" : "");

      const nameSpan = document.createElement("span");
      nameSpan.className = "music-track-name";
      nameSpan.textContent = track.title;

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "music-track-del";
      delBtn.title = "Remove track";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        musicPlayer.removeUserTrack(track.id);
      });

      li.appendChild(nameSpan);
      li.appendChild(delBtn);

      li.addEventListener("click", () => {
        musicPlayer.selectTrack(track.id, true);
      });

      musicTrackList.appendChild(li);
    }
  }

  // =========================================================
  // Exact 3-Second Auto-Hide & Popover Management
  // =========================================================
  function wakeHoverHud() {
    document.body.classList.add("hover");
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      if (!document.body.classList.contains("pause") && !document.body.classList.contains("modal-open")) {
        document.body.classList.remove("hover");
      }
    }, HOVER_TIMEOUT_MS);
  }

  function closePopovers() {
    const wasOpen = document.body.classList.contains("modal-open");
    timerPopover.classList.add("hidden");
    lapsPanel.classList.add("hidden");
    musicPopover.classList.add("hidden");
    hourFormatPopover.classList.add("hidden");
    appearancePopover.classList.add("hidden");
    timerSetBtn.setAttribute("aria-expanded", "false");
    swLapsDrawerBtn.setAttribute("aria-expanded", "false");
    toggleMusicBtn.setAttribute("aria-expanded", "false");
    toggleSettingsBtn.setAttribute("aria-expanded", "false");
    tfBtn.setAttribute("aria-expanded", "false");
    document.body.classList.remove("modal-open");
    if (wasOpen) {
      wakeHoverHud();
    }
  }

  function togglePopover(panel, triggerBtn) {
    const isHidden = panel.classList.contains("hidden");
    closePopovers();
    if (isHidden) {
      panel.classList.remove("hidden");
      triggerBtn.setAttribute("aria-expanded", "true");
      document.body.classList.add("modal-open");
    }
  }

  function syncAppearanceUI() {
    const tfBadges = { 0: "12", 1: "00", 2: "0", 3: "01" };
    tfContainer.setAttribute("data-tf", tfBadges[state.tf] ?? "12");
    hourFormatOptions.forEach((opt) => {
      opt.classList.toggle("active", Number(opt.dataset.tf) === state.tf);
    });

    bgCheckbox.checked = state.bg;
    mainContentArea.classList.toggle("dark", !state.bg);

    toggleSecondsBtn.setAttribute("aria-pressed", String(state.showSeconds));
    toggleDateBtn.setAttribute("aria-pressed", String(state.showDate));

    soundCheckbox.checked = Boolean(state.sound);
    autoLandscapeCheckbox.checked = Boolean(state.autoLandscape);
    autoFullscreenCheckbox.checked = Boolean(state.autoFullscreen);

    togglePinBtn.setAttribute("aria-pressed", String(state.pinned));
    document.body.classList.toggle("pinned", state.pinned);

    updateInstallUI();
    applyScale();
    applyBrightness();
  }

  function updateInstallUI() {
    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      window.navigator.standalone === true;

    if (isStandalone) {
      installPwaBtn.disabled = true;
      installPwaBtn.textContent = "Installed";
      installStatusText.textContent = "Running as installed app";
    } else if (deferredInstallPrompt) {
      installPwaBtn.disabled = false;
      installPwaBtn.textContent = "Install";
      installStatusText.textContent = "Ready to install offline PWA";
    } else if (
      location.protocol !== "https:" &&
      location.hostname !== "localhost" &&
      location.hostname !== "127.0.0.1"
    ) {
      installPwaBtn.disabled = true;
      installPwaBtn.textContent = "Install";
      installStatusText.textContent = "Requires localhost or HTTPS";
    } else {
      installPwaBtn.disabled = true;
      installPwaBtn.textContent = "Install";
      installStatusText.textContent = "Use browser menu if not prompted";
    }
  }

  async function enterFullscreen() {
    if (document.fullscreenElement) return true;
    const fn = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    if (!fn) return false;
    try {
      await fn.call(document.documentElement);
      if (state.autoLandscape) applyLandscapeOrientation();
      return true;
    } catch {
      return false;
    }
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      enterFullscreen();
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  // =========================================================
  // Event Wiring & PWA Registration
  // =========================================================
  function initEvents() {
    const dock = document.getElementById("settings");

    // Only pause auto-hide while a mouse pointer actively hovers over the dock
    dock.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "touch") {
        document.body.classList.add("pause");
        clearTimeout(hoverTimer);
      }
    });
    dock.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") {
        document.body.classList.remove("pause");
        wakeHoverHud();
      }
    });
    // On touch taps inside dock, restart 3s auto-hide so toolbar never stays stuck
    dock.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      if (e.pointerType === "touch") {
        document.body.classList.remove("pause");
        wakeHoverHud();
      }
    });

    document.body.addEventListener("mousemove", (e) => {
      if (e.clientX === lastPointerX && e.clientY === lastPointerY) return;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      if (!dock.contains(e.target)) {
        document.body.classList.remove("pause");
        wakeHoverHud();
      }
    });

    document.body.addEventListener("touchstart", () => {
      document.body.classList.remove("pause");
      wakeHoverHud();
    }, { passive: true });

    document.body.addEventListener("mouseleave", () => {
      document.body.classList.remove("pause");
      clearTimeout(hoverTimer);
      document.body.classList.remove("hover");
    });

    // Mode switcher
    document.querySelectorAll("#mode-switch .seg-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchMode(btn.dataset.mode));
    });

    // Clock controls (custom glass Hour Format popover)
    tfBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(hourFormatPopover, tfBtn);
    });
    hourFormatCloseBtn.addEventListener("click", closePopovers);
    hourFormatOptions.forEach((opt) => {
      opt.addEventListener("click", () => {
        state.tf = Number(opt.dataset.tf);
        saveState();
        syncAppearanceUI();
        renderClock(false);
        closePopovers();
      });
    });

    toggleSecondsBtn.addEventListener("click", () => {
      state.showSeconds = !state.showSeconds;
      saveState();
      syncAppearanceUI();
      renderClock(true);
    });

    toggleDateBtn.addEventListener("click", () => {
      state.showDate = !state.showDate;
      saveState();
      syncAppearanceUI();
      renderClock(false);
    });

    // Timer controls
    timerToggleBtn.addEventListener("click", toggleTimer);
    timerResetBtn.addEventListener("click", resetTimer);
    timerSetBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      syncTimerInputsFromDuration();
      togglePopover(timerPopover, timerSetBtn);
    });
    document.getElementById("timer-popover-close").addEventListener("click", closePopovers);

    timerHoursBtn.addEventListener("click", () => {
      state.timerShowHours = !state.timerShowHours;
      saveState();
      updateTimerButtons();
      renderTimer(true);
    });

    document.getElementById("timer-apply-btn").addEventListener("click", () => {
      const total = getTimerInputTotalSeconds();
      if (total > 0) {
        setTimerDurationSeconds(total);
        closePopovers();
      }
    });

    presetAddBtn.addEventListener("click", () => {
      const total = getTimerInputTotalSeconds();
      if (total <= 0) return;
      const label = presetLabelInput.value.trim();
      state.customPresets.push({
        id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        seconds: total,
      });
      saveState();
      presetLabelInput.value = "";
      renderCustomPresets();
    });

    document.querySelectorAll("#builtin-presets-row .preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        setTimerDurationSeconds(Number(chip.dataset.seconds));
        closePopovers();
      });
    });

    // Stopwatch controls
    swToggleBtn.addEventListener("click", toggleStopwatch);
    swLapBtn.addEventListener("click", recordLap);
    swResetBtn.addEventListener("click", resetStopwatch);
    swLapsDrawerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(lapsPanel, swLapsDrawerBtn);
    });
    document.getElementById("laps-close-btn").addEventListener("click", closePopovers);
    document.getElementById("laps-clear-btn").addEventListener("click", () => {
      swRuntime.laps = [];
      swRuntime.lastLapTotalMs = getStopwatchElapsedMs();
      updateStopwatchButtons();
      renderLapsList();
    });

    swHoursBtn.addEventListener("click", () => {
      state.swShowHours = !state.swShowHours;
      saveState();
      updateStopwatchButtons();
      renderStopwatch(true);
    });

    // Music player controls
    toggleMusicBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(musicPopover, toggleMusicBtn);
    });
    document.getElementById("music-close-btn").addEventListener("click", closePopovers);
    musicPlayBtn.addEventListener("click", () => musicPlayer.toggle());
    musicPrevBtn.addEventListener("click", () => musicPlayer.prev());
    musicNextBtn.addEventListener("click", () => musicPlayer.next());
    musicAddBtn.addEventListener("click", () => musicFileInput.click());
    musicFileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        musicPlayer.addFiles(e.target.files);
        e.target.value = "";
      }
    });
    musicVolumeInput.addEventListener("input", (e) => {
      state.musicVolume = clamp(Number(e.target.value), 0, 100);
      musicPlayer.applyVolume();
      musicVolumeVal.textContent = `${Math.round(state.musicVolume)}%`;
    });
    musicVolumeInput.addEventListener("change", () => saveState());
    musicAutoplayInput.addEventListener("change", (e) => {
      state.musicAutoplayNext = e.target.checked;
      saveState();
      musicPlayer.audioEl.loop = !(state.musicAutoplayNext && musicPlayer.userTracks.length > 1);
    });

    // Settings popover controls
    toggleSettingsBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      togglePopover(appearancePopover, toggleSettingsBtn);
    });
    appearanceCloseBtn.addEventListener("click", closePopovers);

    // Close popovers when clicking outside
    document.addEventListener("click", (e) => {
      const openCases = [
        [timerPopover, timerSetBtn],
        [lapsPanel, swLapsDrawerBtn],
        [musicPopover, toggleMusicBtn],
        [hourFormatPopover, tfBtn],
        [appearancePopover, toggleSettingsBtn],
      ];
      for (const [panel, trigger] of openCases) {
        if (
          !panel.classList.contains("hidden") &&
          !panel.contains(e.target) &&
          e.target !== trigger &&
          !trigger.contains(e.target)
        ) {
          closePopovers();
        }
      }
    });

    // Universal appearance controls
    bgCheckbox.addEventListener("change", (e) => {
      state.bg = e.target.checked;
      saveState();
      mainContentArea.classList.add("fade");
      mainContentArea.classList.toggle("dark", !state.bg);
    });

    scaleInput.addEventListener("input", (e) => {
      state.sc = clamp(Number(e.target.value), SC_MIN, SC_MAX);
      applyScale();
    });
    scaleInput.addEventListener("change", () => saveState());

    brightnessInput.addEventListener("input", (e) => {
      state.br = clamp(Number(e.target.value), BR_MIN, BR_MAX);
      mainContentArea.classList.add("settings");
      applyBrightness();
    });
    brightnessInput.addEventListener("change", () => saveState());

    soundCheckbox.addEventListener("change", (e) => {
      state.sound = e.target.checked;
      saveState();
      syncAppearanceUI();
      if (state.sound) getAudioContext(true);
    });

    autoLandscapeCheckbox.addEventListener("change", (e) => {
      state.autoLandscape = e.target.checked;
      saveState();
      syncAppearanceUI();
      applyLandscapeOrientation();
    });

    autoFullscreenCheckbox.addEventListener("change", (e) => {
      state.autoFullscreen = e.target.checked;
      saveState();
      syncAppearanceUI();
      if (state.autoFullscreen) {
        enterFullscreen();
      }
    });

    togglePinBtn.addEventListener("click", () => {
      state.pinned = !state.pinned;
      saveState();
      syncAppearanceUI();
    });

    toggleFullscreenBtn.addEventListener("click", toggleFullscreen);
    document.addEventListener("fullscreenchange", () => {
      const isFs = Boolean(document.fullscreenElement);
      toggleFullscreenBtn.setAttribute("aria-pressed", String(isFs));
      toggleFullscreenBtn.querySelector(".icon-fs-enter").classList.toggle("hidden", isFs);
      toggleFullscreenBtn.querySelector(".icon-fs-exit").classList.toggle("hidden", !isFs);
      updateLayoutScale();
    });

    // PWA install prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallUI();
    });

    installPwaBtn.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      updateInstallUI();
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      updateInstallUI();
    });

    // Keyboard shortcuts
    document.addEventListener("keydown", (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "SELECT") {
        if (e.key === "Escape") {
          document.activeElement.blur();
          closePopovers();
        }
        return;
      }

      if (e.key === "1") switchMode("clock");
      else if (e.key === "2") switchMode("timer");
      else if (e.key === "3") switchMode("stopwatch");
      else if (e.key === " ") {
        if (state.mode === "timer") {
          e.preventDefault();
          toggleTimer();
        } else if (state.mode === "stopwatch") {
          e.preventDefault();
          toggleStopwatch();
        }
      } else if (e.key.toLowerCase() === "l" && state.mode === "stopwatch") {
        recordLap();
      } else if (e.key.toLowerCase() === "r") {
        if (state.mode === "timer") resetTimer();
        else if (state.mode === "stopwatch") resetStopwatch();
      } else if (e.key.toLowerCase() === "s" && state.mode === "clock") {
        toggleSecondsBtn.click();
      } else if (e.key.toLowerCase() === "b") {
        bgCheckbox.checked = !bgCheckbox.checked;
        bgCheckbox.dispatchEvent(new Event("change"));
      } else if (e.key.toLowerCase() === "m") {
        if (e.shiftKey) musicPlayer.toggle();
        else togglePopover(musicPopover, toggleMusicBtn);
      } else if (e.key.toLowerCase() === "g") {
        togglePopover(appearancePopover, toggleSettingsBtn);
      } else if (e.key.toLowerCase() === "f") {
        toggleFullscreen();
      } else if (e.key.toLowerCase() === "h") {
        togglePinBtn.click();
      } else if (e.key === "Escape") {
        closePopovers();
      }
    });

    window.addEventListener("resize", updateLayoutScale);
    loaderEl.addEventListener("transitionend", () => loaderEl.remove(), { once: true });
  }

  function registerServiceWorker() {
    if (
      "serviceWorker" in navigator &&
      (location.protocol === "https:" ||
        location.hostname === "localhost" ||
        location.hostname === "127.0.0.1")
    ) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  }

  // =========================================================
  // Boot
  // =========================================================
  document.addEventListener("DOMContentLoaded", () => {
    initEvents();
    syncAppearanceUI();
    syncTimerInputsFromDuration();
    renderCustomPresets();
    updateTimerButtons();
    updateStopwatchButtons();
    renderLapsList();
    renderMusicUI();
    musicPlayer.loadUserTracks();
    switchMode(state.mode);
    updateLayoutScale();
    if (state.autoLandscape) applyLandscapeOrientation();
    if (state.autoFullscreen) {
      enterFullscreen().then((entered) => {
        if (entered) return;
        const onFirstGesture = async () => {
          if (!state.autoFullscreen || document.fullscreenElement) {
            cleanup();
            return;
          }
          const ok = await enterFullscreen();
          if (ok) cleanup();
        };
        const cleanup = () => {
          document.removeEventListener("pointerdown", onFirstGesture, true);
          document.removeEventListener("click", onFirstGesture, true);
          document.removeEventListener("touchstart", onFirstGesture, true);
          document.removeEventListener("keydown", onFirstGesture, true);
        };
        document.addEventListener("pointerdown", onFirstGesture, true);
        document.addEventListener("click", onFirstGesture, true);
        document.addEventListener("touchstart", onFirstGesture, true);
        document.addEventListener("keydown", onFirstGesture, true);
      });
    }
    wakeHoverHud();
    registerServiceWorker();

    loaderEl.classList.add("remove");
    requestAnimationFrame(tickLoop);
  });
})();
