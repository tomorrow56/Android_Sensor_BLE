# StackChan IMU remote (head tracking)

Drive a StackChan head (yaw + pitch) in real time by tilting the phone. The phone runs this repository's `app_for_m5` in **Binary IMU (32B) / 100 Hz** mode as a BLE peripheral; the StackChan (CoreS3, ESP32-S3) acts as BLE central, runs a complementary filter on the stream, and maps phone tilt to head motion inside the official StackChan firmware as a Mooncake app named `IMU.REMOTE`. The official face, idle motion, and AI.AGENT voice apps stay intact; `IMU.REMOTE` is one more launcher entry.

Measured on the reference unit (official firmware v1.6.2 base): ~102 packets/s over BLE, 0 sequence gaps / 0 CRC errors / 0 queue drops over 15k+ packets, connection interval 15 ms, notification arrival p95 ≈ 15 ms.

## Layout

| Path | What it is |
| --- | --- |
| `firmware/main/apps/app_imu_remote/` | Mooncake app + transport-independent packet parser / attitude filter / tilt mapping (`imu_packet.*`) |
| `firmware/main/hal/hal_ble_imu_central.*` | NimBLE central: scan, connect, MTU exchange, CCCD subscribe, notify → stream parser → queue |
| `firmware/tests/imu_packet_test.cpp` | Host unit tests for the parser, filter, unwrapper, slew limiter, and mapping |
| `patches/registration.patch` | Registers the app in `firmware/main/apps/apps.h` and `firmware/main/main.cpp`, and adds the host test to `firmware/tests/CMakeLists.txt` |
| `patches/xiaozhi-audio-fixes.patch` | Optional AI.AGENT speech fixes (see "AI.AGENT audio" below); apply inside `firmware/xiaozhi-esp32/` |

## Integration into the official firmware

Base: [m5stack/StackChan](https://github.com/m5stack/StackChan) firmware v1.6.2 (commit `28b9f0c`), ESP-IDF v6.1.

1. Clone the official repository and fetch its sub-repositories:

   ```sh
   git clone https://github.com/m5stack/StackChan.git
   cd StackChan/firmware
   python3 ./fetch_repos.py
   ```

2. Copy this example's `firmware/` tree over the official `firmware/` tree (paths already match). The build globs `main/apps/**/*.cpp`, so no CMake edit is needed for the app itself.
3. Apply the registration patch from the official repository root:

   ```sh
   git apply /path/to/StackChan_IMU_Remote/patches/registration.patch
   ```

   The app is registered after `AppSetup` (warm-reboot index 7) and reuses the existing `icon_controller.bin` launcher icon.
4. (Optional, recommended) Apply the audio fixes inside the xiaozhi tree, or add the same hunks to `firmware/patches/xiaozhi-esp32.patch` so `fetch_repos.py` reapplies them:

   ```sh
   cd firmware/xiaozhi-esp32
   git apply /path/to/StackChan_IMU_Remote/patches/xiaozhi-audio-fixes.patch
   ```
5. Build and flash. **Back up the full 16 MB flash first** (`esptool.py read_flash 0x0 0x1000000 backup.bin`) so the stock firmware can be restored byte-for-byte:

   ```sh
   idf.py build
   esptool.py --chip esp32s3 --port /dev/ttyACM0 --baud 921600 \
     --before default-reset --after hard-reset write_flash \
     --flash-mode dio --flash-size 16MB --flash-freq 80m \
     0xd000 build/ota_data_initial.bin 0x20000 build/stack-chan.bin
   ```

   The app image goes to `ota_0` (0x20000); NVS (servo zero calibration) is untouched.

## Phone setup

In `app_for_m5`: select **Binary IMU (32B) / 100 Hz**, enable accelerometer, gyroscope, and gravity, then start streaming. The app advertises service `0x180A` with characteristic `0x2A57` (READ + NOTIFY); no pairing or bonding is required. Note that Android exposes `0x2A57` as a 16-bit UUID while the 128-bit form also exists — the central accepts both (NimBLE's `ble_uuid_cmp` never matches across UUID widths, which otherwise causes a connect/disconnect loop).

## Use

1. Open `IMU.REMOTE` on the StackChan. Until a phone connects, the head slowly sweeps pitch through {30, 150, …, 870} tenths of a degree every 2 s. Read the on-screen `PITCH TEST` value when the face looks level; that is your pitch level (30 on the reference unit).
2. Start the phone stream. On connect, hold the phone still in your neutral pose for about a second; the app calibrates against gravity and starts tracking. Tilt left/right for yaw, forward/back for pitch.
3. Tap the screen (or press the head) to recalibrate. If packets stop for more than 1 s the head returns home; tracking resumes with a fresh calibration on reconnect.
4. Leaving the app warm-reboots back to the launcher (the official firmware's pattern for BLE/Wi-Fi resource handover).

## Tuning

Defaults live in `app_imu_remote.cpp` (`MappingConfig` in `imu_packet.h`); servo angles are in tenths of a degree.

| Parameter | Default | Meaning |
| --- | ---: | --- |
| `yaw_gain` / `pitch_gain` | 1.0 / 1.0 | Head angle per degree of phone tilt |
| `pitch_neutral_tenths` | 150 | Resting pitch (12° above level 30; travel 12° down / 55° up) |
| `pitch_min_tenths` / `pitch_max_tenths` | 30 / 700 | Pitch clamp (servo range is 30..870) |
| `yaw_limit_tenths` | 900 | Yaw clamp (±90°; servo range is ±1280) |
| `deadband_deg` | 2.5 | Tilt deadband around neutral |
| smoothing tau | 120 ms | First-order smoothing of the target angles |
| motion speed | 500 | Servo speed passed to the motion layer |
| slew limit | 100°/s yaw, 75°/s pitch | Caps sudden large swings |
| spike rejection | 40° | Gravity corrections farther than this from the gyro prediction are ignored |

Two robustness details worth knowing: roll is unwrapped across the ±180° seam so crossing it cannot snap the head, and input tilt is clamped (roll ±75°, pitch ±60°) before mapping.

## Host tests

```sh
cmake -S firmware/tests -B build-host-tests
cmake --build build-host-tests
ctest --test-dir build-host-tests --output-on-failure
```

Covers packet parsing and CRC, stream resynchronization, attitude estimation and calibration, spike rejection, angle unwrapping, slew limiting, and tilt mapping.

## AI.AGENT audio

Adding a BLE app changed task placement enough to expose a known upstream issue: choppy AI.AGENT speech on CoreS3 (m5stack/StackChan Issue #54). The bundled `xiaozhi-audio-fixes.patch` combines:

- [PR #145](https://github.com/m5stack/StackChan/pull/145): pin the Opus codec and AFE tasks to core 1 (FPU tasks otherwise stick to whichever core they first run on and can starve against the priority-8 audio input task on core 0).
- Pin `audio_output` to core 1 as well, and raise `opus_codec` priority 2 → 4.
- Grow the decoded-audio cushion from 2 to 6 frames (360 ms) and the compressed decode queue from 20 to 100 packets (6 s). The server sends a reply sentence as a burst; the stock 1.2 s queue dropped most of it (sequence gaps up to 48 frames measured).
- Packet-loss concealment: the MQTT protocol inserts empty-payload markers for sequence gaps (up to 8 per gap) and the audio service decodes them as Opus PLC frames, preserving playback cadence.
- Stall instrumentation: logs `playback stalls: n=… max=…ms decode_late=…` and `decode queue full, dropped …` so remaining glitches can be attributed (device-late vs network-late).

With these, measured sequence gaps fell from up to 48 frames to at most 8, with PLC covering the small ones. Residual multi-frame losses appear to be on-air Wi-Fi loss; keeping the phone's BLE stream stopped while using AI.AGENT also seemed to help, plausibly 2.4 GHz coexistence.

## Notes

- Servo zero calibration is read from the official firmware's NVS (`servo` namespace) and never written by this app.
- The BLE central initializes NimBLE lazily and tolerates being opened after other BLE users; it probes host state with `ble_hs_get_enabled_state()` instead of `ble_hs_synced()`, which dereferences a NULL host pointer before `nimble_port_init()`.
- Diagnostics: the app logs a 1 s summary line (`[IMU.REMOTE] ble sub=… pkts=… gaps=… crc=… drops=… itvl=… mtu=… p95=…ms`) and a decimated CSV (`imu,seq,ts,pitch,roll,…`) over USB serial.
