# Project verification

- WebUI samples are static HTML and JavaScript; no package installation is needed.
- Serve from the repository root with
  `python3 -m http.server 8000 --bind 127.0.0.1`.
- Check JavaScript syntax with `node --check <sample>/app.js` and check
  whitespace in tracked changes with `git diff --check`.
- Web Bluetooth requires HTTPS or localhost and a supported browser such as
  desktop Chrome or Edge. HTTP and syntax checks do not verify WebGL rendering
  or physical BLE connectivity.
- KineticArt and DigitalTwin use relative script paths. Public aliases redirect
  to their HTML files so the browser resolves assets within each sample folder.
