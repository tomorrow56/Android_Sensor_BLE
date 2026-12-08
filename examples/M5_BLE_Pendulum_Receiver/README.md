# M5 BLE pendulum receiver

This M5Unified/NimBLE central measures the arrival timing and pitch of the
`app_for_m5` binary IMU stream. It provides an attitude estimate and a
motor-command placeholder for bench measurements.

## Run

1. Install the ESP32 Arduino board support, M5Unified and NimBLE-Arduino
   2.3.7. Select your M5
   board and upload `M5_BLE_Pendulum_Receiver.ino`.
2. Open `app_for_m5` on the phone. Select **Binary IMU (32B)** and leave the
   rate at **100 Hz (10 ms)**. Start collection after the M5 connects, or leave
   collection running as the M5 connects. Keep other devices that advertise
   the same service away during the test because the sketch selects the first
   matching advertisement.
3. Open Serial at **115200 baud**. The sketch requests MTU 517 and a
   15–30 ms connection interval, and prints the negotiated MTU and connection
   parameter request result. MTU ≥35 fits the packet in one notification.

## Binary IMU v1

The characteristic UUID is `00002A57-0000-1000-8000-00805F9B34FB` on service
`0000180A-0000-1000-8000-00805F9B34FB`. Each frame is 32 bytes, little-endian.

| Offset | Type | Field |
| --- | --- | --- |
| 0 | u8 | Magic `0xA5` |
| 1 | u8 | Version `0x01` |
| 2–3 | u16 | Sequence, wraps from 65535 to 0 |
| 4–7 | u32 | Gyro sensor timestamp in milliseconds, low 32 bits |
| 8–13 | i16 × 3 | Acceleration XYZ, scaled by 256 per m/s² |
| 14–19 | i16 × 3 | Gyro XYZ, scaled by 512 per rad/s |
| 20–25 | i16 × 3 | Gravity XYZ, scaled by 256 per m/s² |
| 26 | u8 | Bits 0–2 indicate valid accel, gyro and gravity, respectively. Bit 3 signals a notification submission failure on the previous packet. |
| 27 | u8 | Reserved, zero |
| 28–29 | u8 × 2 | Accel and gravity sample ages in ms, saturated at 255 |
| 30–31 | u16 | CRC-16/CCITT over bytes 0–29, polynomial `0x1021`, initial value `0xFFFF` |

Sensor values are rounded with ties to even and clamped to the signed
16-bit range. The sketch collects bytes across notification boundaries and
resynchronizes on the next candidate magic after a version or CRC failure.

## Calibrate and check the fault display

Mount the phone upright, with the display facing forward and its X axis
along the pitch pivot. The sketch uses Android's reported gravity signs,
as the cube visualizer does for tilt. For this mount it computes pitch
from `atan2(gz, gy)` and uses gyro X for pitch rate. Hold the phone at the
reference upright position until the pitch settles, then press **BtnA**
to zero the displayed and logged pitch. Verify pitch and rate signs
with a small tilt. `PITCH_SIGN` sets the sign of both. If the mounting
rotates the pitch axis, adjust `GYRO_AXIS` and the corresponding gravity
plane together.

Leave `ENABLE_MOTOR_OUTPUT` at 0 for these measurements. The sketch makes
no PWM writes and the PID placeholder returns zero. It shows a fault
and forces the command to zero while disconnected, before valid gravity
initializes pitch, when valid packets stop for more than 100 ms, or when
the calibrated pitch exceeds 35° in magnitude. Test the timeout by
stopping phone transmission and test the angle limit by tilting the
phone by hand.

## CSV and latency gate

```csv
seq,recv_us,sensor_ts_ms,pitch_deg,rate_dps,seq_gaps_total
```

`recv_us` is the M5's local monotonic clock when the notification containing
the final packet byte arrived. Frames completed in one notification share
a receive timestamp. `sensor_ts_ms` is the phone's independent sensor clock.
Lines beginning with `#` are connection diagnostics. The display reports
CRC failures, missing forward sequence numbers and nearest-rank p50/p95/max
for the last 128 inter-arrival intervals. Sequence and interval measurements
skip the boundary between BLE connections.

At 100 Hz with a stable connection, collect at least 129 packets and check
that **inter-arrival p95 ≤ 30 ms** over the resulting 128 intervals. Record
sequence gaps and CRC failures along with p95. This gate measures spacing at
the receiver. The two device clocks would need alignment to measure one-way
latency.
