# Project verification

- The original five WebUI samples are static HTML and JavaScript; no package
  installation is needed for them.
- WebUI_Globe is imported from interactive-3d-globe at `15ddf11` and needs
  Node.js 22 / pnpm 10.4.1. In its directory run `pnpm install --frozen-lockfile`,
  `pnpm check`, then `GITHUB_PAGES=true pnpm exec vite build`.
  Pages publishes its `dist/public/index.html`, `assets/` and `images/` only.
  Verify routing under `/Android_Sensor_BLE/WebUI_Globe/`, local images and
  WebGL rendering. Mock country/weather APIs for repeatable UI checks.
  Its Vite image transform replaces inaccessible upstream image URLs with
  bundled assets; attribution is in the app and its README.
  Keep its upstream wouter patch byte-identical to match the lockfile; unified
  diff context includes significant whitespace. Exclude `WebUI_Globe/patches/**`
  from whitespace-only diff checks.
- Globe GPS regression: mock BLE with latitude 43.065 / longitude 141.3068,
  stationary gyro and tilted gravity, then repeat without a gyro. Check initial
  centering, manual recentering, continued sensor operation and paused packets.
  `gps-coordinates` must retain received values; `target-coordinates` must agree
  to four decimals after GPS navigation while stationary. Also test southern
  latitudes and the antimeridian. Animation callbacks must read current props;
  gravity controls must preserve the GPS-relative tilt baseline.
- Serve from the repository root with
  `python3 -m http.server 8000 --bind 127.0.0.1`.
- Check JavaScript syntax with `node --check <sample>/app.js` and check
  whitespace in tracked changes with `git diff --check`.
- Web Bluetooth requires HTTPS or localhost and a supported browser such as
  desktop Chrome or Edge. HTTP and syntax checks do not verify WebGL rendering
  or physical BLE connectivity.
- KineticArt and DigitalTwin use relative script paths. Legacy Vercel aliases
  redirect to their HTML files; GitHub Pages uses the sample directory URLs.
- Public demos deploy through `.github/workflows/pages.yml` to GitHub Pages.
  Vercel automatic deployments are disabled with `git.deploymentEnabled: false`.
- Sonification's `app.js` and `index.html` match the source repository at
  `c51ef5b`; retain the integrated README's GitHub Pages links when merging.
