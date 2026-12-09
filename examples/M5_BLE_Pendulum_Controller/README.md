# M5Stack Core2 BLE pendulum controller

The Core2 receives the Android app’s 32-byte binary IMU stream over BLE. It applies a complementary filter in phone sample time and uses the last gyro reading to predict pitch between notifications. An ESP timer wakes a dedicated control task at 500 Hz. The position loop runs at 50 Hz. BLE connection management, serial and display run in the Arduino loop.

## Wiring and power

| Signal | Core2 GPIO | Connection |
| --- | --- | --- |
| ENC_L_A / ENC_L_B | 16 / 35 | Left encoder phases A/B |
| ENC_R_A / ENC_R_B | 36 / 17 | Right encoder phases A/B |
| PWMA / AIN1 / AIN2 | 25 / 26 / 27 | TB6612FNG channel A, left motor |
| PWMB / BIN1 / BIN2 | 32 / 33 / 13 | TB6612FNG channel B, right motor |
| STBY | 14 | TB6612FNG standby, active low |
| Logic and encoder VCC | 3.3 V | TB6612FNG VCC and both encoder supplies |
| Motor VM | 2S LiPo | Battery positive to TB6612FNG VM |
| Ground | Common GND | Core2, driver, encoders and battery negative |

**Check the GPIO map before wiring.** The encoder pins avoid Core2-internal signals: GPIO39 is the touchscreen interrupt and GPIO34 is the PDM microphone data line, so neither is used. GPIO35/36 are input-only ADC pins and have no internal pull-ups; add external 3.3 V pull-ups if your encoder needs them (Pololu magnetic encoders drive push-pull outputs and do not). Verify the pins against your board revision. [M5Stack Core2 pin map](https://docs.m5stack.com/en/core/Core2)

Keep motor VM separate from the Core2’s 5 V logic supply, with common ground. Two motor options are supported. Default (`ENCODER_PRESENT 0`): plain TT gear motors (1:48, 3-6 V, ~200 rpm and ~0.8 kgf*cm stall at 6 V, ~1.5 A stall current) with 65 mm TT wheels, angle-only balancing; the position loop stays inactive and the body will slowly drift. With encoders fitted (TT encoder disc + photo interrupter on the inner shaft end, or Pololu 75:1 HPCB motors with magnetic encoders), set `ENCODER_PRESENT 1` and `COUNTS_PER_REV` to enable the position loop. TT motors have plastic-gear backlash and a high start deadband; `MOTOR_DEADBAND` defaults to 30, tune it per motor. Change `COUNTS_PER_REV` to the measured x4 counts per output revolution and `WHEEL_DIAMETER_MM` to your wheel diameter. The 20 kHz, 8-bit PWM defaults to a cap of 200/255 for 6 V motors on 2S. Adjust the cap for your motor and supply. Keep GPIO-controlled STBY for the boot and fault interlock and fit a pull-down if your driver board lacks one. A board with STBY tied high can be used for logic-only bench checks with VM disconnected. Restore GPIO-controlled STBY before powering motors. For a different driver, adapt the output functions to its input and disable behavior.

## Bring-up and tuning

1. Compile with ESP32 Arduino core 3.0.7, NimBLE-Arduino 2.3.7, M5Unified and M5GFX 0.2.19.

   ```sh
   arduino-cli compile --fqbn esp32:esp32:m5stack_core2 examples/M5_BLE_Pendulum_Controller
   ```

2. Start the phone’s binary stream with gyro and gravity enabled. Mount the phone with +Y up and the pitch axis along X. Support the upright chassis with wheels off the ground. Run `zero` while stationary. Confirm pitch and gyro rate turn positive for the same direction of rotation.
3. With motors disabled, roll each wheel forward by hand and check that logged average position increases for either wheel. Flip `ENCODER_SIGN_L` or `ENCODER_SIGN_R` if needed. With `kpp 0`, `kdp 0` and `kh 0`, hold the chassis upright, run `en`, and tip it slightly. Each wheel must drive toward the lean. Positive pitch means a forward lean, positive gyro rate means increasing pitch, and positive logical motor output must roll the wheel forward. Use `MOTOR_SIGN_L` and `MOTOR_SIGN_R` to correct polarity. The CSV reports signed duties after applying those polarity settings.
4. Send `dis` or press BtnB. With the wheels still raised, check that interrupting notifications or disconnecting BLE stops the motors. Tune the inner loop first, starting with proportional response and adding gyro damping. Then bring up the position and velocity gains gradually. Keep heading gain at zero until both wheels track correctly, then increase it if needed.

| Gain | Default | Units |
| --- | ---: | --- |
| `kpa` | 12.0 | PWM/degree |
| `kda` | 0.9 | PWM/(degree/s) |
| `kpp` | 6.0 | degree/m |
| `kdp` | 2.5 | degree/(m/s) |
| `kh` | 0.0 | PWM/count of left-right difference |

Motor tuning defines include `MOTOR_DEADBAND` (0), `PWM_SLEW_PER_SEC` (2000 duty units/s) and `MAX_WHEEL_SPEED_MPS` (2.0 per wheel, using filtered velocities). The position loop limits the target tilt to ±8°.

## Arming, safety and serial

The motors start disabled. BtnA arms only with a flowing gyro and gravity stream, pitch within 5° of the current zero, and healthy encoders below the speed limit. A successful BtnA arm also zeroes pitch. Use `zero` for initial calibration and `en` to arm using the stored calibration. BtnA again, BtnB or `dis` stops the motors. A valid-packet gap over 100 ms, BLE disconnect, missing IMU data, tilt beyond 35°, an encoder read failure or either wheel exceeding the speed limit drops STBY and zeros PWM immediately. Faults leave the controller disarmed until a new enable request. Estimation and logging continue as data allows, and the serial port prints the stop reason.

Open serial at **921600 baud** with CR or LF line endings.

| Command | Behavior |
| --- | --- |
| `en` / `dis` | Arm with the same safety checks as BtnA, or disable |
| `zero` | Disarm if active, calibrate pitch and reset the target to the current position |
| `kpa <v>`, `kda <v>`, `kpp <v>`, `kdp <v>`, `kh <v>` | Set gains in RAM |
| `gains` | Print gains |
| `pos <m>` | Set position target offset in meters from the position captured at arm or zero |
| `log <hz>` | Set CSV rate, 0–100 Hz, default 50. Use 0 to pause CSV. |
| `help` | Show commands |

CSV columns are `t_ms,pitch_deg,rate_dps,target_deg,pos_m,vel_mps,cmdL,cmdR,enabled`. Position is the mean of the two wheel displacements from encoder startup. Lines beginning with `#` contain status or command feedback. Five-second status includes valid packets, sequence gaps, CRC failures, queue drops, mean arrival interval, armed state and gains.
