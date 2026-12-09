# Duke32_AIO BLE pendulum controller

The Bit Trade One Duke32_AIO uses an ESP32-WROOM-32 and an onboard L293D. The controller receives the Android app’s 32-byte binary IMU stream over BLE. It applies a complementary filter in phone sample time and uses the last gyro reading to predict pitch between notifications. An ESP timer wakes a dedicated control task at 500 Hz. With wheel encoders fitted, the position loop runs at 50 Hz.

## Wiring and power

| Signal | GPIO or terminal | Connection |
| --- | --- | --- |
| Left TT motor | `Motor_LEFT` | L293D channels 3/4, EN 19, IN1 14, IN2 15 |
| Right TT motor | `Motor_RIGHT` | L293D channels 1/2, EN 18, IN1 12, IN2 13 |
| Motor supply | Motor-power connector | 2S LiPo or 6×AA |
| Status LED | GPIO27 | Onboard WS2812B |
| Optional OLED | GPIO21 SDA / GPIO22 SCL | 0.96-inch 128×64 I²C SSD1306 at address `0x3C` |
| Optional left encoder | GPIO32 / GPIO33 (Grove DIGI0) | `ENC_L_A` / `ENC_L_B` |
| Optional right encoder | GPIO26 / GPIO25 (Grove DIGI1) | `ENC_R_A` / `ENC_R_B` |

Observe the marked motor-power polarity. D1 provides reverse-connection protection and ground is common on the board. The L293D logic supply (VCC1) is tied to the motor supply net on this board. Add a **470–1000 µF electrolytic capacitor** across the motor-power input, positive lead to positive and negative lead to ground. The board has only 10 µF there. [Duke32_AIO schematic](https://github.com/tomorrow56/Duke32_AIO/blob/master/ESP32_camrobo_v04_Schema.pdf)

The default setup uses 1:48 TT gear motors (3–6 V, about 200 rpm and 0.8 kgf·cm stall torque at 6 V) with 65 mm wheels. The L293D is rated for 600 mA continuous and 1.2 A peak per channel and has thermal shutdown. TT stall current is about 1.5 A at 6 V, above the driver’s peak rating. Avoid prolonged stalls. The pitch cutoff and, with encoders, the overspeed cutoff help limit runaway. Fit a DIP16 heatsink if the L293D gets hot.

The enable pins use 20 kHz, 8-bit PWM. At full duty (`PWM_MAX_DUTY 255`), the L293D’s roughly 1.4–1.8 V drop brings a nominal 7.4 V supply to roughly 6 V at the motor. Adjust the cap for your supply and motors. A stop sets both enable duties to zero so the wheels coast. `MOTOR_DEADBAND` defaults to 30 and the slew limit is 2000 duty units/s.

## Bring-up and tuning

1. Compile with ESP32 Arduino core 3.0.7 and NimBLE-Arduino 2.3.7. For the optional OLED, set `USE_OLED 1` and install Adafruit SSD1306 and its dependencies. The default `USE_OLED 0` needs no display library.

   ```sh
   arduino-cli compile --fqbn esp32:esp32:esp32 examples/Duke32_Pendulum_Controller
   ```

2. Start the phone’s binary stream with gyro and gravity enabled. Mount the phone with +Y up and the pitch axis along X. Support the upright chassis with the wheels off the ground and run `zero` while stationary. Confirm pitch and gyro rate turn positive for the same direction of rotation.
3. With `kpp 0`, `kdp 0` and `kh 0`, hold the chassis upright, run `en`, and tip it slightly. Each wheel must drive toward the lean. Positive logical output should roll the wheel forward. Use `MOTOR_SIGN_L` and `MOTOR_SIGN_R` to correct polarity. CSV reports signed duties after polarity correction. With the wheels still raised, verify that interrupting notifications or disconnecting BLE stops both motors.
4. Tune the inner loop first. Start with proportional response (`kpa`) and add gyro damping (`kda`). The default `ENCODER_PRESENT 0` balances by angle only, so the chassis can drift.
5. After fitting encoders, set `ENCODER_PRESENT 1` and set `COUNTS_PER_REV` to the measured ×4 quadrature counts per output revolution. With the motors disabled, roll each wheel forward by hand and check that logged position increases. Adjust `ENCODER_SIGN_L` or `ENCODER_SIGN_R` as needed. Gradually increase `kpp` and `kdp` for position and velocity control. The position loop limits the target tilt to ±8°. Keep `kh` at zero until both wheels track correctly.

| Gain | Default | Units |
| --- | ---: | --- |
| `kpa` | 12.0 | PWM/degree |
| `kda` | 0.9 | PWM/(degree/s) |
| `kpp` | 6.0 | degree/m |
| `kdp` | 2.5 | degree/(m/s) |
| `kh` | 0.0 | PWM/count of left-right difference |

## Button, LED and safety

The board's onboard MODE button (GPIO0 to GND) is the control button: short press toggles enable, long press (>=1 s) zero-calibrates. GPIO0 is the boot-mode strapping pin, but after boot it works as a plain input; only holding it during reset or power-on enters download mode. GPIO2 is not connected on this board.

A short press toggles enable on release. A hold of at least one second runs `zero` once. Zero calibration requires fresh gyro and gravity and disarms the motors if active. Arming uses the stored calibration and requires a flowing gyro and gravity stream, pitch within 5° of zero, and healthy encoders below the speed limit when fitted.

| LED | State |
| --- | --- |
| Blue blink | Scanning or connecting |
| Green solid | Connected and disabled |
| Green fast blink | Enabled |
| Red solid | Safety cutoff, latched until the next enable attempt, or hardware initialization failure |

The motors start disabled. A valid-packet gap over 100 ms, BLE disconnect, missing IMU data, tilt beyond 35°, an encoder read failure or either wheel exceeding 2.0 m/s cuts both enables immediately. Estimation and logging continue as data allows, and the serial port prints the stop reason.

## Serial commands

Open serial at **921600 baud** with CR or LF line endings.

| Command | Behavior |
| --- | --- |
| `en` / `dis` | Arm with the same safety checks as a short button press, or disable |
| `zero` | Disarm if active, calibrate pitch and reset the target to the current position |
| `kpa <v>`, `kda <v>`, `kpp <v>`, `kdp <v>`, `kh <v>` | Set gains in RAM |
| `gains` | Print gains |
| `pos <m>` | Set position target offset in meters from the position captured at arm or zero |
| `log <hz>` | Set CSV rate, 0–100 Hz, default 50. Use 0 to pause CSV. |
| `help` | Show commands |

CSV columns are `t_ms,pitch_deg,rate_dps,target_deg,pos_m,vel_mps,cmdL,cmdR,enabled`. Position is the mean of the two wheel displacements from encoder startup. Lines beginning with `#` contain status or command feedback. Five-second status includes valid packets, sequence gaps, CRC failures, queue drops, mean arrival interval, armed state and gains.
