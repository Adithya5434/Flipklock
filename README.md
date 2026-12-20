# Flipklock

A minimalist, offline-ready **split-flap Clock, Timer, and Stopwatch** web app inspired by the classic Fliqlo screensaver, built as an installable Progressive Web App (PWA) with zero external dependencies.

![Flipklock Preview](./screenshot.png)

## Features

- **Authentic Split-Flap Aesthetic**
  - Smooth 2-stage 3D flip animation, subtle top/bottom flap gradients, optical kerning adjustments, pure black background, and optional **Show Flaps** borderless mode.
  - Auto-scales cleanly to any landscape or portrait screen without blurry text.
  - Auto-hiding translucent control dock (disappears after 3 seconds of inactivity; pin anytime).

- **Clock Mode**
  - 4 hour formats via glass popover menu: `1-12 AM/PM`, `01-12 AM/PM`, `00-23`, and `0-23`.
  - Toggleable **Seconds** card (`HH | MM` or `HH | MM | SS`).
  - Toggleable **Date** badge.

- **Timer Mode**
  - Custom `H:M:S` duration editor + built-in quick presets (`1m`, `5m`, `10m`, `15m`, `25m`, `45m`, `1h`).
  - **Custom Presets**: Save and remove your own labeled presets (stored in `localStorage`).
  - Optional `HH` card toggle, subtle bottom progress bar, Web Audio completion chime, and finish pulse.

- **Stopwatch Mode**
  - Live `MM | SS` (or `HH | MM | SS`) flip cards plus a matching mini centiseconds card (`33ms` cadence).
  - **Laps** drawer with split/total times and fastest/slowest lap highlighting.

- **Background Music Player**
  - Add your own local audio files (`.mp3`, `.wav`, `.ogg`, `.m4a`, `.flac`, etc.), saved offline in IndexedDB.
  - Track selector, Play/Pause/Prev/Next, **Loudness** slider, and **Autoplay next** toggle.

- **Offline PWA**
  - Installable on desktop (Chrome / Edge) and mobile (Android Chrome / iOS Safari) when served over HTTPS or `localhost`, with full offline caching via Service Worker.

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `1` / `2` / `3` | Switch to Clock / Timer / Stopwatch |
| `Space` | Start / Pause (Timer or Stopwatch) |
| `L` | Record Lap (Stopwatch) |
| `R` | Reset (Timer or Stopwatch) |
| `S` | Toggle Seconds (Clock) |
| `B` | Toggle Show Flaps |
| `M` / `Shift+M` | Open Music menu / Play-Pause music |
| `H` | Pin / Unpin bottom toolbar |
| `F` | Toggle Fullscreen |
| `Esc` | Close open popover |

## Running Locally & Installing as a PWA

> **Note:** Browsers only enable PWA installation and Service Workers on `http://localhost` or `https://` (not `file://` or plain `http://192.168.x.x`).

### Option 1: With Node.js
Run the included zero-dependency static server:

```bash
node server.js
```

Then open `http://localhost:4173/` and click **Install** in your browser address bar or toolbar.

### Option 2: Without Node.js
- **Using Python 3** (supports full PWA install & offline Service Worker):
  ```bash
  python -m http.server 4173
  ```
  Then open `http://localhost:4173/` in your browser.
- **Direct in Browser (no server needed)**:
  Open `index.html` directly in any modern browser. All Clock, Timer, Stopwatch, custom preset, and local music features work offline-only PWA app installation and Service Worker caching require `http://localhost` or `https://`.

## Credits & Attribution

- **Fliqlo** by **Yuji Adachi** ([fliqlo.com](https://fliqlo.com/)) - Flipklock's visual styling, split-flap proportions, and `fliqlo.woff2` numeral font originate from Fliqlo (`© 2026 9031`).
