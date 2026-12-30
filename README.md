# FXWINNERS — Consistency to Profitability (v3.1)

FXWINNERS is a browser-based trading study platform built with a true-black and neon-blue visual system, featuring a scrollable homepage feature tour, 3D orbital brand wordmark, unified Lightweight Charts charting for Live Chart and Pro Chart, TradingView-style drawing tools with a fullscreen floating favourites toolbar, historical Bar Replay (1x–10x), IndexedDB Saved Chart Layouts, a 17-metric paper backtest tracker, and the **DATE Strategy Academy**.

## What Changed in v3.1

- **Idle Glitch Eliminated (`css/motion-graphics.css`, `js/motion-engine.js`)**
  - Removed continuous idle zooming, pulsing, bobbing, parallax transform jitter, oscillating scroll reveals, and background particle loops.
  - Preserved intentional scroll-triggered reveals (settling stably once visible), tab transitions, interaction flashes (`120ms`), Academy animations, and added controlled scroll-triggered neon-blue lightning bolts.
- **Global Neon-Blue-on-Black Theme (`css/design-system.css`, `css/pro.css`)**
  - Centralized CSS variables (`#000000` background, `#00BFFF` neon blue, `#4DD9FF` bright cyan, `#CFEFFF` body text) while preserving green/red candles, amber warnings, and red errors.
- **Premium 3D FXWINNERS Logo**
  - Sharp, bold-italic 3D layered wordmark with neon-blue orbital rings and dynamic axis rotation.
  - Removed the raster logo image from the landing-page hero while retaining `assets/fxwinners-logo.png` in the Academy section and favicon.
- **Scrollable Homepage Feature Tour (`index.html`)**
  - Full-width clickable feature cards with direct hash destinations (`#tools`, `#replay`, `#backtest`, `#academy`, `#layouts`), sticky Home button, scroll restoration, upcoming book **`THE PROCESS`** by **DAVID JOHN MHINA** (`Coming Soon`), patience quote, and **TRADER** breakdown art.
- **DATE Strategy Academy (`js/date-academy.js`, `index.html`)**
  - Preserved 100% of trading rules, CHOCH/BOS logic, Fibonacci levels, signals, entries, invalidation, targets, and 15-bar spacing.
  - Replaced `assets/discipline-academy.jpeg` with the full-quality uncropped **TRADING** breakdown image, retained the FXWINNERS crest, and placed the **Success in Trading** iceberg image at the bottom end of the Academy section.
- **Unified Live Chart & Pro Chart (`index.html`, `pro.html`, `js/pro-app.js`)**
  - Removed **Twelve Data** feed and raw manual canvas candle rendering from Pro Chart.
  - Removed **Pine Script v6** (`js/pine-worker.js`, editor, execution, and Supabase helper methods). Unrelated Supabase database structures remain untouched.
  - Pro Chart now uses **Lightweight Charts v4.2.0** with the same Deriv public data provider as Live Chart (plus free Binance `BTCUSDT` and offline CSV import), plus an optional TradingView live-view fallback.
  - Unified drawing tools (`js/tv-tools.js`) with a floating icon-only Favourites toolbar along the top of the chart (accessible in fullscreen).
- **Historical Bar Replay (1x, 2x, 3x, 5x, 7x, 10x)**
  - Slim bottom control panel with starting-candle selection, Cut Again, play/pause, stepping, explicit `HISTORICAL REPLAY` badge, and all six requested playback speeds.
- **Saved Chart Layouts (`js/layouts-store.js`)**
  - Shared **IndexedDB** persistence across Live Chart and Pro Chart (no auth or paid cloud required), storing real JSON drawing coordinates, symbol/timeframe, zoom range, candle settings, favourite tools, and toolbar prefs, with a modular sync adapter hook for future Supabase sync.

## Quick Deploy

See [DEPLOY.md](DEPLOY.md) for deployment instructions to Vercel, Netlify, or GitHub Pages.
