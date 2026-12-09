#include <Arduino.h>
#include <NimBLEDevice.h>
#include <driver/pulse_cnt.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <mutex>

#define USE_OLED 0
#define USE_BUTTON 1

#if USE_OLED
#include <Wire.h>
#include <Adafruit_SSD1306.h>
#endif

// Duke32_AIO L293D enable and direction inputs.
#define MOTOR_L_EN 19
#define MOTOR_L_IN1 14
#define MOTOR_L_IN2 15
#define MOTOR_R_EN 18
#define MOTOR_R_IN1 12
#define MOTOR_R_IN2 13
#define STATUS_LED 27
#define ENC_L_A 32
#define ENC_L_B 33
#define ENC_R_A 26
#define ENC_R_B 25

#define ENCODER_SIGN_L +1
#define ENCODER_SIGN_R +1
#define MOTOR_SIGN_L +1
#define MOTOR_SIGN_R +1
// Set to 1 when wheel encoders are fitted (enables the position loop and the
// encoder fault checks). 0 = angle-only balancing, e.g. plain TT gear motors.
#define ENCODER_PRESENT 0
#define COUNTS_PER_REV 910
#define WHEEL_DIAMETER_MM 65.0f
#define PWM_MAX_DUTY 255
#define MOTOR_DEADBAND 30  // TT gear motors need a push to start; tune per motor
#define PWM_SLEW_PER_SEC 2000.0f
#define MAX_WHEEL_SPEED_MPS 2.0f
#define MAX_TARGET_ANGLE_DEG 8.0f
#define DEFAULT_LOG_HZ 50

#if USE_BUTTON
// The board's onboard MODE button (GPIO0 to GND) doubles as the control button:
// short press toggles enable, long press (>=1 s) zero-calibrates. GPIO0 is the
// boot-mode strapping pin, but after boot it is a plain input; only holding it
// during reset/power-on enters download mode. GPIO2 is not connected on this board.
static constexpr int BUTTON_PIN = 0;
static constexpr int BUTTON_MODE = INPUT_PULLUP;
#endif

static constexpr float PITCH_SIGN = +1.0f;
static constexpr size_t GYRO_AXIS = 0;
static constexpr float ALPHA = 0.98f;
static constexpr float RAD_TO_DEG_F = 57.2958f;
static constexpr uint32_t WATCHDOG_US = 100000;
static constexpr float MAX_PITCH_DEG = 35.0f;
static constexpr float ARM_PITCH_DEG = 5.0f;
static constexpr uint32_t CONTROL_US = 2000;
static constexpr uint32_t OUTER_US = 20000;
static constexpr float METERS_PER_COUNT = 3.14159265f * WHEEL_DIAMETER_MM / (1000.0f * COUNTS_PER_REV);
static constexpr float VELOCITY_FILTER_SEC = 0.020f;
static constexpr size_t PACKET_QUEUE_DEPTH = 64;

static const NimBLEUUID serviceUUID("0000180A-0000-1000-8000-00805F9B34FB");
static const NimBLEUUID charUUID("00002A57-0000-1000-8000-00805F9B34FB");
static NimBLEClient* pClient = nullptr;
static std::mutex scanMutex;
static NimBLEAddress targetAddress;
static bool targetFound = false;

struct Packet {
  uint64_t recvUs;
  uint32_t sensorTsMs;
  uint16_t seq;
  uint8_t flags;
  float gravityY;
  float gravityZ;
  float rateDps;
};

static QueueHandle_t packetQueue;
static uint8_t stream[32];
static size_t streamSize = 0;
static std::atomic<uint32_t> packetsOk{0};
static std::atomic<uint32_t> crcErrors{0};
static std::atomic<uint32_t> queueDrops{0};
static std::atomic<bool> linkConnected{false};
static std::atomic<bool> subscribed{false};

struct Wheel {
  int pwm;
  int in1;
  int in2;
  int motorSign;
  int encoderSign;
  pcnt_unit_handle_t counter = nullptr;
  int counts = 0;
  float countsPerSec = 0;
  float duty = 0;
  int output = 0;
  bool haveCounts = false;
};

struct Gains {
  float kpa = 12.0f;
  float kda = 0.9f;
  float kpp = 6.0f;
  float kdp = 2.5f;
  float kh = 0.0f;
};

struct Telemetry {
  uint32_t ms = 0;
  float pitchDeg = 0;
  float rate = 0;
  float targetAngle = 0;
  float position = 0;
  float velocity = 0;
  int cmdL = 0;
  int cmdR = 0;
  bool enabled = false;
  bool fault = false;
  bool connected = false;
  uint32_t gaps = 0;
  float intervalMs = 0;
  Gains gains;
};

enum class Action { Toggle, Enable, Zero, Kpa, Kda, Kpp, Kdp, Kh, Position };
struct Command {
  Action action;
  float value;
};

struct SerialAction {
  const char* name;
  Action action;
};

static uint16_t readU16(const uint8_t* bytes) {
  return uint16_t(bytes[0]) | (uint16_t(bytes[1]) << 8);
}

static int32_t readI16(const uint8_t* bytes) {
  const int32_t value = readU16(bytes);
  return value < 0x8000 ? value : value - 0x10000;
}

static uint16_t crc16(const uint8_t* bytes, size_t length) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < length; ++i) {
    crc ^= uint16_t(bytes[i]) << 8;
    for (int bit = 0; bit < 8; ++bit) {
      crc = (crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1;
    }
  }
  return crc;
}

// NimBLE owns the stream buffer while subscribed. Only complete packets cross to loop().
static void notifyCallback(NimBLERemoteCharacteristic*, uint8_t* bytes, size_t length, bool) {
  const uint64_t recvUs = esp_timer_get_time();
  for (size_t i = 0; i < length; ++i) {
    if (streamSize == 0 && bytes[i] != 0xA5) continue;
    stream[streamSize++] = bytes[i];
    if (streamSize < sizeof(stream)) continue;

    if (stream[1] == 0x01 && crc16(stream, 30) == readU16(stream + 30)) {
      const Packet packet{
        recvUs,
        uint32_t(readU16(stream + 4)) | (uint32_t(readU16(stream + 6)) << 16),
        readU16(stream + 2),
        stream[26],
        readI16(stream + 22) / 256.0f,
        readI16(stream + 24) / 256.0f,
        PITCH_SIGN * readI16(stream + 14 + 2 * GYRO_AXIS) / 512.0f * RAD_TO_DEG_F
      };
      ++packetsOk;
      // Never block BLE. Count overruns separately from air-side sequence gaps.
      if (xQueueSend(packetQueue, &packet, 0) != pdTRUE) ++queueDrops;
      streamSize = 0;
    } else {
      if (stream[1] == 0x01) ++crcErrors;
      // Drop the first byte, then keep the suffix beginning at the next possible magic.
      size_t next = 1;
      while (next < streamSize && stream[next] != 0xA5) ++next;
      streamSize -= next;
      memmove(stream, stream + next, streamSize);
    }
  }
}

class ScanCallbacks : public NimBLEScanCallbacks {
  void onResult(const NimBLEAdvertisedDevice* device) override {
    if (!device->isAdvertisingService(serviceUUID)) return;
    std::lock_guard<std::mutex> lock(scanMutex);
    if (!targetFound) {
      targetAddress = device->getAddress();
      targetFound = true;
    }
  }
};

static ScanCallbacks scanCallbacks;

class ClientCallbacks : public NimBLEClientCallbacks {
  void onConnect(NimBLEClient*) override {
    streamSize = 0;
    linkConnected.store(true);
  }

  void onDisconnect(NimBLEClient*, int) override {
    linkConnected.store(false);
  }
};

static ClientCallbacks clientCallbacks;

static bool connectToPhone(const NimBLEAddress& address) {
  if (pClient == nullptr) {
    pClient = NimBLEDevice::createClient();
    if (pClient) pClient->setClientCallbacks(&clientCallbacks, false);
  }
  if (pClient == nullptr || !pClient->connect(address)) {
    Serial.println("# BLE connection failed");
    return false;
  }
  const bool requested = pClient->updateConnParams(6, 12, 0, 400);
  Serial.printf("# Connection parameter request %s, MTU=%u, interval=%u (x1.25ms)\n",
                requested ? "submitted" : "failed", unsigned(pClient->getMTU()),
                unsigned(pClient->getConnInfo().getConnInterval()));

  auto* service = pClient->getService(serviceUUID);
  auto* characteristic = service ? service->getCharacteristic(charUUID) : nullptr;
  if (characteristic && characteristic->canNotify() &&
      characteristic->subscribe(true, notifyCallback)) {
    return true;
  }
  Serial.println("# Sensor notification subscription failed");
  pClient->disconnect();
  return false;
}

// Encoders and motor outputs. The control task owns these after setup.
static Wheel left{MOTOR_L_EN, MOTOR_L_IN1, MOTOR_L_IN2, MOTOR_SIGN_L, ENCODER_SIGN_L};
static Wheel right{MOTOR_R_EN, MOTOR_R_IN1, MOTOR_R_IN2, MOTOR_SIGN_R, ENCODER_SIGN_R};
static bool hardwareReady = false;

static bool initEncoder(Wheel& wheel, int pinA, int pinB) {
  pcnt_unit_config_t unit{};
  unit.low_limit = -30000;
  unit.high_limit = 30000;
  unit.flags.accum_count = true;
  if (pcnt_new_unit(&unit, &wheel.counter) != ESP_OK) return false;

  const pcnt_glitch_filter_config_t filter{1000};  // nanoseconds
  if (pcnt_unit_set_glitch_filter(wheel.counter, &filter) != ESP_OK) return false;

  pcnt_chan_config_t pins{};
  pins.edge_gpio_num = pinA;
  pins.level_gpio_num = pinB;
  pcnt_channel_handle_t a = nullptr;
  pcnt_channel_handle_t b = nullptr;
  if (pcnt_new_channel(wheel.counter, &pins, &a) != ESP_OK) return false;
  pins.edge_gpio_num = pinB;
  pins.level_gpio_num = pinA;
  if (pcnt_new_channel(wheel.counter, &pins, &b) != ESP_OK) return false;

  // Both edges of both phases count. A leading B gives positive counts.
  return pcnt_channel_set_edge_action(a, PCNT_CHANNEL_EDGE_ACTION_INCREASE,
                                      PCNT_CHANNEL_EDGE_ACTION_DECREASE) == ESP_OK &&
         pcnt_channel_set_edge_action(b, PCNT_CHANNEL_EDGE_ACTION_DECREASE,
                                      PCNT_CHANNEL_EDGE_ACTION_INCREASE) == ESP_OK &&
         pcnt_channel_set_level_action(a, PCNT_CHANNEL_LEVEL_ACTION_INVERSE,
                                       PCNT_CHANNEL_LEVEL_ACTION_KEEP) == ESP_OK &&
         pcnt_channel_set_level_action(b, PCNT_CHANNEL_LEVEL_ACTION_INVERSE,
                                       PCNT_CHANNEL_LEVEL_ACTION_KEEP) == ESP_OK &&
         pcnt_unit_add_watch_point(wheel.counter, unit.low_limit) == ESP_OK &&
         pcnt_unit_add_watch_point(wheel.counter, unit.high_limit) == ESP_OK &&
         pcnt_unit_enable(wheel.counter) == ESP_OK &&
         pcnt_unit_clear_count(wheel.counter) == ESP_OK &&
         pcnt_unit_start(wheel.counter) == ESP_OK;
}

static bool initMotor(const Wheel& wheel) {
  pinMode(wheel.pwm, OUTPUT);
  digitalWrite(wheel.pwm, LOW);
  pinMode(wheel.in1, OUTPUT);
  pinMode(wheel.in2, OUTPUT);
  digitalWrite(wheel.in1, LOW);
  digitalWrite(wheel.in2, LOW);
  return ledcAttach(wheel.pwm, 20000, 8) && ledcWrite(wheel.pwm, 0);
}

static bool readWheel(Wheel& wheel, float dt) {
  int raw;
  if (!wheel.counter || pcnt_unit_get_count(wheel.counter, &raw) != ESP_OK) return false;
  const int counts = raw * wheel.encoderSign;
  if (wheel.haveCounts) {
    const float sample = (int64_t(counts) - wheel.counts) / dt;
    wheel.countsPerSec += dt / (VELOCITY_FILTER_SEC + dt) * (sample - wheel.countsPerSec);
  }
  wheel.counts = counts;
  wheel.haveCounts = true;
  return true;
}

static void writeMotor(Wheel& wheel, int output) {
  if (output == wheel.output) return;
  if ((output > 0) != (wheel.output > 0) || (output < 0) != (wheel.output < 0)) {
    ledcWrite(wheel.pwm, 0);
    digitalWrite(wheel.in1, output > 0 ? HIGH : LOW);
    digitalWrite(wheel.in2, output < 0 ? HIGH : LOW);
  }
  ledcWrite(wheel.pwm, abs(output));
  wheel.output = output;
}

static void driveWheel(Wheel& wheel, float command, float dt) {
  if (command != 0) command += copysignf(MOTOR_DEADBAND, command);
  const float limited = std::clamp(command, -float(PWM_MAX_DUTY), float(PWM_MAX_DUTY));
  const float step = PWM_SLEW_PER_SEC * dt;
  wheel.duty += std::clamp(limited - wheel.duty, -step, step);
  writeMotor(wheel, int(lroundf(wheel.duty)) * wheel.motorSign);
}

// The packet filter uses phone sample time even when BLE delivers a batch.
// Control predicts from the most recently received filtered sample using ESP32 time.
static bool havePacket = false;
static bool havePitch = false;
static bool haveImu = false;
static bool streamFlowing = false;
static uint64_t lastPacketUs = 0;
static uint32_t previousSensorTsMs = 0;
static uint16_t previousSeq = 0;
static uint32_t seqGaps = 0;
static float meanIntervalMs = 0.0f;
static float pitch = 0.0f;
static float pitchOffset = 0.0f;
static float rateDps = 0.0f;

static float wrapPitch(float degrees) {
  return remainderf(degrees, 360.0f);
}

static void handlePacket(const Packet& packet) {
  streamFlowing = havePacket && packet.recvUs - lastPacketUs <= WATCHDOG_US;
  if (havePacket) {
    const uint16_t advance = uint16_t(packet.seq - previousSeq);
    if (advance > 1 && advance < 0x8000) seqGaps += advance - 1;
    const float intervalMs = (packet.recvUs - lastPacketUs) * 0.001f;
    meanIntervalMs = meanIntervalMs == 0 ? intervalMs : meanIntervalMs + 0.05f * (intervalMs - meanIntervalMs);
  }
  const uint32_t dtMs = packet.sensorTsMs - previousSensorTsMs;
  if (havePitch && streamFlowing && dtMs <= WATCHDOG_US / 1000) {
    pitch = wrapPitch(pitch + rateDps * (dtMs * 0.001f));
  } else {
    havePitch = false;
  }
  previousSeq = packet.seq;
  previousSensorTsMs = packet.sensorTsMs;
  lastPacketUs = packet.recvUs;
  havePacket = true;

  rateDps = (packet.flags & 0x02) ? packet.rateDps : 0.0f;
  const bool haveGravity = (packet.flags & 0x04) && (packet.gravityY != 0.0f || packet.gravityZ != 0.0f);
  haveImu = (packet.flags & 0x02) && haveGravity;
  if (haveGravity) {
    const float pitchAcc = PITCH_SIGN * atan2f(packet.gravityZ, packet.gravityY) * RAD_TO_DEG_F;
    pitch = havePitch ? wrapPitch(pitch + (1.0f - ALPHA) * wrapPitch(pitchAcc - pitch)) : pitchAcc;
    havePitch = true;
  }
}

// Controller state and the queues shared with the UI.
static QueueHandle_t commandQueue;
static QueueHandle_t telemetryQueue;
static QueueHandle_t messageQueue;
static std::atomic<bool> stopRequested{false};
static TaskHandle_t controlTaskHandle;
static esp_timer_handle_t controlTimer;

static Telemetry state;
static float targetPosition = 0;
static float positionOrigin = 0;
static float headingOrigin = 0;
static uint64_t lastOuterUs = 0;
static bool encoderOK = false;

static void report(const char* message) {
  xQueueSend(messageQueue, &message, 0);
}

static bool connected() {
  return subscribed.load() && linkConnected.load();
}

static void disable(const char* reason) {
  // Drop both enables before updating either motor's direction outputs.
  ledcWrite(left.pwm, 0);
  ledcWrite(right.pwm, 0);
  writeMotor(left, 0);
  writeMotor(right, 0);
  left.duty = right.duty = 0;
  state.targetAngle = 0;
  state.enabled = false;
  report(reason);
}

static void safetyDisable(const char* reason) {
  disable(reason);
  state.fault = true;
}

static bool freshImu(uint64_t nowUs) {
  return havePacket && havePitch && haveImu && nowUs - lastPacketUs <= WATCHDOG_US;
}

static bool wheelOverspeed() {
  return std::max(fabsf(left.countsPerSec), fabsf(right.countsPerSec)) * METERS_PER_COUNT >
         MAX_WHEEL_SPEED_MPS;
}

static float headingCounts() {
  return float(int64_t(left.counts) - right.counts);
}

static void handleCommand(const Command& command, uint64_t nowUs) {
  switch (command.action) {
    case Action::Toggle:
      if (state.enabled) {
        disable("disabled by button");
        break;
      }
      [[fallthrough]];
    case Action::Enable:
      if (state.enabled) break;
      state.fault = false;
      if (!hardwareReady || !encoderOK || wheelOverspeed() || !connected() ||
          !streamFlowing || !freshImu(nowUs) || fabsf(state.pitchDeg) >= ARM_PITCH_DEG) {
        report("enable refused: check hardware, wheel speed, IMU stream and pitch < 5 deg");
        break;
      }
      positionOrigin = targetPosition = state.position;
      headingOrigin = headingCounts();
      lastOuterUs = 0;
      state.enabled = true;
      report("enabled");
      break;
    case Action::Zero:
      if (!connected() || !freshImu(nowUs)) {
        report("zero refused: waiting for fresh gyro and gravity");
        break;
      }
      if (state.enabled) disable("disabled for zero calibration");
      pitchOffset = wrapPitch(pitchOffset + state.pitchDeg);
      state.pitchDeg = 0;
      positionOrigin = targetPosition = state.position;
      report("zero calibrated");
      break;
    case Action::Kpa: state.gains.kpa = command.value; break;
    case Action::Kda: state.gains.kda = command.value; break;
    case Action::Kpp: state.gains.kpp = command.value; break;
    case Action::Kdp: state.gains.kdp = command.value; break;
    case Action::Kh: state.gains.kh = command.value; break;
    case Action::Position: targetPosition = positionOrigin + command.value; break;
  }
}

static void controlTick(uint64_t nowUs, float dt) {
#if ENCODER_PRESENT
  const bool leftOK = readWheel(left, dt);
  const bool rightOK = readWheel(right, dt);
  encoderOK = leftOK && rightOK;
#else
  encoderOK = true;  // angle-only mode: no encoder fault checks
#endif
  state.position = (float(left.counts) + float(right.counts)) * 0.5f * METERS_PER_COUNT;
  state.velocity = (left.countsPerSec + right.countsPerSec) * 0.5f * METERS_PER_COUNT;

  const uint64_t ageUs = havePacket ? nowUs - lastPacketUs : 0;
  const float horizon = std::min<uint64_t>(ageUs, WATCHDOG_US) * 1e-6f;
  state.pitchDeg = wrapPitch(pitch + rateDps * horizon - pitchOffset);
  state.rate = rateDps;

  if (state.enabled) {
    if (!connected()) safetyDisable("BLE disconnected");
    else if (ageUs > WATCHDOG_US) safetyDisable("IMU packet timeout");
    else if (!haveImu || !havePitch) safetyDisable("missing gyro or gravity");
    else if (fabsf(state.pitchDeg) > MAX_PITCH_DEG) safetyDisable("pitch limit exceeded");
    else if (!encoderOK) safetyDisable("encoder read failed");
    else if (wheelOverspeed()) safetyDisable("wheel speed limit exceeded");
  }
  if (!state.enabled) return;

  if (nowUs - lastOuterUs >= OUTER_US) {
    lastOuterUs = nowUs;
    const float angle = state.gains.kpp * (targetPosition - state.position) -
                        state.gains.kdp * state.velocity;
    state.targetAngle = std::clamp(angle, -MAX_TARGET_ANGLE_DEG, MAX_TARGET_ANGLE_DEG);
  }
  const float command = state.gains.kpa * (state.pitchDeg - state.targetAngle) +
                        state.gains.kda * rateDps;
  const float heading = state.gains.kh * (headingOrigin - headingCounts());
  driveWheel(left, command + heading, dt);
  driveWheel(right, command - heading, dt);
}

static void wakeControl(void*) {
  xTaskNotifyGive(controlTaskHandle);
}

static void runControl(void*) {
  uint64_t previousUs = esp_timer_get_time();
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    const uint64_t nowUs = esp_timer_get_time();
    const float dt = std::max<uint64_t>(nowUs - previousUs, 1) * 1e-6f;
    previousUs = nowUs;

    const bool wasEnabled = state.enabled;
    if (connected()) {
      // Bound work to the queue depth. Use a fresh clock after draining the queue.
      Packet packet;
      for (size_t i = 0; i < PACKET_QUEUE_DEPTH && xQueueReceive(packetQueue, &packet, 0) == pdTRUE; ++i) {
        if (state.enabled && packet.recvUs - lastPacketUs > WATCHDOG_US) safetyDisable("IMU packet timeout");
        handlePacket(packet);
        if (state.enabled) {
          if (!haveImu) safetyDisable("missing gyro or gravity");
          else if (fabsf(wrapPitch(pitch - pitchOffset)) > MAX_PITCH_DEG) safetyDisable("pitch limit exceeded");
        }
      }
    } else {
      if (state.enabled) safetyDisable("BLE disconnected");
      havePacket = havePitch = haveImu = streamFlowing = false;
      rateDps = 0;
      meanIntervalMs = 0;
    }

    const bool stopped = stopRequested.exchange(false);
    if (stopped) {
      xQueueReset(commandQueue);
      disable("disabled by user");
    }
    const uint64_t tickUs = esp_timer_get_time();
    controlTick(tickUs, dt);

    Command command;
    if (!stopped && xQueueReceive(commandQueue, &command, 0) == pdTRUE) {
      // A simultaneous arm/toggle must not undo a fault in this tick.
      if (!wasEnabled || state.enabled ||
          (command.action != Action::Enable && command.action != Action::Toggle)) {
        handleCommand(command, tickUs);
      }
    }

    state.ms = tickUs / 1000;
    state.cmdL = left.output;
    state.cmdR = right.output;
    state.connected = connected();
    state.gaps = seqGaps;
    state.intervalMs = meanIntervalMs;
    xQueueOverwrite(telemetryQueue, &state);
  }
}

// Arduino loop owns BLE connection management, button, serial and OLED.
static bool controllerReady = false;
static unsigned logHz = DEFAULT_LOG_HZ;
static Telemetry latest;

static void printGains(const Gains& gains) {
  Serial.printf("kpa=%.3f kda=%.3f kpp=%.3f kdp=%.3f kh=%.3f\n",
                gains.kpa, gains.kda, gains.kpp, gains.kdp, gains.kh);
}

static void submit(Action action, float value = 0.0f) {
  if (!controllerReady) {
    Serial.println("# controller unavailable");
    return;
  }
  const Command command{action, value};
  if (xQueueSend(commandQueue, &command, 0) != pdTRUE) Serial.println("# command queue full");
}

static void serialCommand(char* line) {
  const char* name = strtok(line, " \t");
  if (!name) return;
  const char* argument = strtok(nullptr, " \t");
  if (!argument) {
    if (!strcmp(name, "en")) submit(Action::Enable);
    else if (!strcmp(name, "dis")) stopRequested.store(true);
    else if (!strcmp(name, "zero")) submit(Action::Zero);
    else if (!strcmp(name, "gains")) {
      if (controllerReady) xQueuePeek(telemetryQueue, &latest, 0);
      Serial.print("# ");
      printGains(latest.gains);
    } else if (!strcmp(name, "help")) {
      Serial.println("# en | dis | zero | gains | kpa <v> | kda <v> | kpp <v> | kdp <v> | kh <v> | pos <m> | log <0-100 Hz> | help");
    } else {
      Serial.println("# invalid command; use help");
    }
    return;
  }

  char* end;
  const float value = strtof(argument, &end);
  if (end == argument || *end || !std::isfinite(value) || fabsf(value) > 10000 ||
      strtok(nullptr, " \t")) {
    Serial.println("# expected one finite number in [-10000, 10000]");
    return;
  }
  if (!strcmp(name, "log")) {
    if (value >= 0 && value <= 100 && floorf(value) == value) logHz = unsigned(value);
    else Serial.println("# log rate must be an integer from 0 to 100");
    return;
  }
  static constexpr SerialAction actions[] = {
    {"kpa", Action::Kpa}, {"kda", Action::Kda}, {"kpp", Action::Kpp},
    {"kdp", Action::Kdp}, {"kh", Action::Kh}, {"pos", Action::Position},
  };
  for (const auto& entry : actions) {
    if (!strcmp(name, entry.name)) {
      submit(entry.action, value);
      return;
    }
  }
  Serial.println("# invalid command; use help");
}

static void pollSerial() {
  static char line[80];
  static size_t length = 0;
  static bool overflow = false;
  for (size_t i = 0; i < 128 && Serial.available(); ++i) {
    const char ch = Serial.read();
    if (ch == '\r' || ch == '\n') {
      if (overflow) Serial.println("# command line too long");
      else if (length) {
        line[length] = '\0';
        serialCommand(line);
      }
      length = 0;
      overflow = false;
    } else if (length < sizeof(line) - 1 && ch != '\0') {
      line[length++] = ch;
    } else {
      overflow = true;
    }
  }
}

static void pollBle() {
  static uint32_t retryMs = millis() - 1000;
  if (connected()) return;
  subscribed.store(false);
  if ((pClient && pClient->isConnected()) || millis() - retryMs < 1000) return;

  auto* scan = NimBLEDevice::getScan();
  NimBLEAddress address;
  bool found;
  {
    std::lock_guard<std::mutex> lock(scanMutex);
    found = targetFound;
    if (found) address = targetAddress;
  }
  if (found) {
    scan->stop();
    xQueueReset(packetQueue);
    subscribed.store(connectToPhone(address));
    {
      std::lock_guard<std::mutex> lock(scanMutex);
      targetFound = false;
    }
    retryMs = millis();
  } else if (!scan->isScanning()) {
    scan->start(0, false, true);
    retryMs = millis();
  }
}

#if USE_BUTTON
static void pollButton() {
  static bool rawPressed = false;
  static bool pressed = false;
  static bool longPress = false;
  static uint32_t changedMs = 0;
  static uint32_t pressedMs = 0;
  const uint32_t nowMs = millis();
  const bool sample = digitalRead(BUTTON_PIN) == LOW;

  if (sample != rawPressed) {
    rawPressed = sample;
    changedMs = nowMs;
  }
  if (rawPressed != pressed && nowMs - changedMs >= 25) {
    pressed = rawPressed;
    if (pressed) {
      pressedMs = changedMs;
      longPress = false;
    } else if (!longPress) {
      submit(changedMs - pressedMs >= 1000 ? Action::Zero : Action::Toggle);
    }
  }
  if (pressed && rawPressed && !longPress && nowMs - pressedMs >= 1000) {
    longPress = true;
    submit(Action::Zero);
  }
}
#endif

// Keep blinking while the Arduino loop is blocked in BLE connection setup.
static void runStatusLed(void*) {
  uint32_t previousColor = 0xFFFFFFFF;
  for (;;) {
    Telemetry status;
    xQueuePeek(telemetryQueue, &status, 0);
    const uint32_t nowMs = millis();
    uint32_t color;
    if (!hardwareReady || status.fault) color = 0x200000;
    else if (!connected()) color = (nowMs / 500) % 2 ? 0x000020 : 0;
    else if (status.enabled) color = (nowMs / 125) % 2 ? 0x002000 : 0;
    else color = 0x002000;

    if (color != previousColor) {
      neopixelWrite(STATUS_LED, uint8_t(color >> 16), uint8_t(color >> 8), uint8_t(color));
      previousColor = color;
    }
    vTaskDelay(pdMS_TO_TICKS(25));
  }
}

#if USE_OLED
static Adafruit_SSD1306 display(128, 64, &Wire, -1);
static bool oledReady = false;

static void updateDisplay() {
  if (!oledReady) return;
  display.clearDisplay();
  display.setCursor(0, 0);
  display.printf("BLE %s\nMotor %s\nPitch %+.2f deg\nTarget %+.2f deg\n"
                 "Packets %lu\nGaps %lu  CRC %lu\nInterval %.1f ms\n",
                 latest.connected ? "connected" : "searching",
                 !controllerReady || !hardwareReady ? "unavailable" : latest.enabled ? "ON" : "OFF",
                 latest.pitchDeg, latest.targetAngle, static_cast<unsigned long>(packetsOk.load()),
                 static_cast<unsigned long>(latest.gaps), static_cast<unsigned long>(crcErrors.load()),
                 latest.intervalMs);
  display.display();
}
#endif

void setup() {
  Serial.begin(921600);
  Serial.println("t_ms,pitch_deg,rate_dps,target_deg,pos_m,vel_mps,cmdL,cmdR,enabled");
  const bool motorL = initMotor(left);
  const bool motorR = initMotor(right);
  neopixelWrite(STATUS_LED, 32, 0, 0);
#if USE_BUTTON
  pinMode(BUTTON_PIN, BUTTON_MODE);
#endif
#if ENCODER_PRESENT
  const bool encoderL = initEncoder(left, ENC_L_A, ENC_L_B);
  const bool encoderR = initEncoder(right, ENC_R_A, ENC_R_B);
#else
  const bool encoderL = true;
  const bool encoderR = true;
  Serial.println("# ENCODER_PRESENT=0: angle-only balancing (position loop inactive)");
#endif
  hardwareReady = motorL && motorR && encoderL && encoderR;
  if (!hardwareReady) Serial.println("# PWM or PCNT initialization failed; motors locked out");

  packetQueue = xQueueCreate(PACKET_QUEUE_DEPTH, sizeof(Packet));
  commandQueue = xQueueCreate(16, sizeof(Command));
  telemetryQueue = xQueueCreate(1, sizeof(Telemetry));
  messageQueue = xQueueCreate(16, sizeof(const char*));
  if (!packetQueue || !commandQueue || !telemetryQueue || !messageQueue) {
    Serial.println("# queue allocation failed; motors locked out");
    return;
  }

  esp_timer_create_args_t timer{};
  timer.callback = wakeControl;
  timer.name = "pendulum";
  if (esp_timer_create(&timer, &controlTimer) != ESP_OK ||
      xTaskCreatePinnedToCore(runControl, "pendulum", 4096, nullptr, 4,
                              &controlTaskHandle, ARDUINO_RUNNING_CORE) != pdPASS ||
      esp_timer_start_periodic(controlTimer, CONTROL_US) != ESP_OK) {
    Serial.println("# control scheduler failed; motors locked out");
    return;
  }

#if USE_OLED
  Wire.begin(21, 22);
  oledReady = display.begin(SSD1306_SWITCHCAPVCC, 0x3C, false, false);
  if (oledReady) {
    display.setTextColor(SSD1306_WHITE);
    updateDisplay();
  } else {
    Serial.println("# OLED initialization failed");
  }
#endif

  NimBLEDevice::init("");
  NimBLEDevice::setMTU(517);
  auto* scan = NimBLEDevice::getScan();
  scan->setScanCallbacks(&scanCallbacks, false);
  scan->setActiveScan(true);
  scan->setMaxResults(0);
  controllerReady = true;
  if (xTaskCreate(runStatusLed, "status-led", 3072, nullptr, 1, nullptr) != pdPASS) {
    neopixelWrite(STATUS_LED, 0, 0, 0);
    Serial.println("# status LED task failed");
  }
}

void loop() {
  if (controllerReady) {
#if USE_BUTTON
    pollButton();
#endif
    xQueuePeek(telemetryQueue, &latest, 0);
    const char* message;
    while (xQueueReceive(messageQueue, &message, 0) == pdTRUE) Serial.printf("# %s\n", message);
  }
  pollSerial();

  const uint32_t nowMs = millis();
  static uint32_t logMs = nowMs;
  if (controllerReady && logHz && nowMs - logMs >= 1000 / logHz) {
    logMs = nowMs;
    Serial.printf("%lu,%.3f,%.3f,%.3f,%.4f,%.4f,%d,%d,%u\n",
                  static_cast<unsigned long>(latest.ms), latest.pitchDeg, latest.rate,
                  latest.targetAngle, latest.position, latest.velocity,
                  latest.cmdL, latest.cmdR, unsigned(latest.enabled));
  }

  static uint32_t statusMs = nowMs;
  if (nowMs - statusMs >= 5000) {
    statusMs = nowMs;
    Serial.printf("# stats ok=%lu gaps=%lu crc=%lu queue_drops=%lu interval_ms=%.2f enabled=%u ",
                  static_cast<unsigned long>(packetsOk.load()), static_cast<unsigned long>(latest.gaps),
                  static_cast<unsigned long>(crcErrors.load()), static_cast<unsigned long>(queueDrops.load()),
                  latest.intervalMs, unsigned(latest.enabled));
    printGains(latest.gains);
  }

#if USE_OLED
  static uint32_t displayMs = nowMs - 100;
  if (nowMs - displayMs >= 100) {
    displayMs = nowMs;
    updateDisplay();
  }
#endif
  if (controllerReady) pollBle();
  delay(1);
}
