# Project verification

- The original five WebUI samples are static HTML and JavaScript; no package
  installation is needed for them.
- WebUI_Globe is imported from interactive-3d-globe at `15ddf11` and needs
  Node.js 22 / pnpm 10.4.1. In its directory run `pnpm install --frozen-lockfile`,
  `pnpm check`, then `GITHUB_PAGES=true pnpm exec vite build`.
  Pages publishes its `dist/public/index.html`, `assets/`, `images/` and `data/` only.
  Verify routing under `/Android_Sensor_BLE/WebUI_Globe/`, local images and
  WebGL rendering. Mock country/weather APIs for repeatable UI checks.
  Its Vite image transform replaces inaccessible upstream image URLs with
  bundled assets; attribution is in the app and its README.
  Keep its upstream wouter patch byte-identical to match the lockfile; unified
  diff context includes significant whitespace. Exclude `WebUI_Globe/patches/**`
  from whitespace-only diff checks.
- WebUI_BLE_Dashboard is imported from Android_BLE_Sensor_Dashboard at
  `0cbb3880337affc518afda5323552e28a1cb0709` and also needs Node.js 22 /
  pnpm 10.4.1. In its directory run `pnpm install --frozen-lockfile`,
  `pnpm check`, then `GITHUB_PAGES=true pnpm exec vite build`.
  Pages publishes its `dist/public/index.html` and `assets/` only.
  Verify routing under `/Android_Sensor_BLE/WebUI_BLE_Dashboard/` and mock BLE
  notifications for complete, fragmented and concatenated JSON objects.
  Also verify disconnect and the visible unsupported-browser error.
  Its map tiles come from the standard OpenStreetMap tile service and need no
  API key; fonts come from Google Fonts. Mock the tile images for repeatable
  rendering checks. Pages builds must not
  request Manus or analytics endpoints. Keep its wouter patch byte-identical
  and exclude `WebUI_BLE_Dashboard/patches/**` from whitespace-only checks.
- Globe GPS regression: mock BLE with latitude 43.065 / longitude 141.3068,
  stationary gyro and tilted gravity, then repeat without a gyro. Check initial
  centering, manual recentering, continued sensor operation and paused packets.
  `gps-coordinates` must retain received values; `target-coordinates` must agree
  to four decimals after GPS navigation while stationary. Also test southern
  latitudes and the antimeridian. Animation callbacks must read current props;
  gravity controls must preserve the GPS-relative tilt baseline.
- REST Countries v3.1 is deprecated and redirects to an error document; curl
  following redirects can report HTTP 200 while browser requests fail. Country
  metadata now uses the bundled MPL-2.0 snapshot in `client/public/data/` from
  apilayer/restcountries at `bd615177b61c3f2d6644afa0f1a7644dc7d28daa`.
  Keep the source JSON and license byte-identical. Exclude
  `WebUI_Globe/client/public/data/LICENSE.txt` from whitespace-only checks;
  upstream includes a blank line at EOF. Its population is historical, not live.
  Verify real Nominatim requests from a browser as well as mocked HTTP errors,
  retries, ocean results, timeouts and canceled/stale responses.
  Weather failure must not hide country details or fabricate zero readings.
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
