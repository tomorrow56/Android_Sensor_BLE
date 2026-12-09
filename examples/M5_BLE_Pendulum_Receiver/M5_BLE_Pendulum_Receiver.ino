#include <M5Unified.h>
#include <NimBLEDevice.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>
#include <mutex>

#define ENABLE_MOTOR_OUTPUT 0

static constexpr float PITCH_SIGN = +1.0f;
static constexpr size_t GYRO_AXIS = 0;  // 0=X, 1=Y, 2=Z. Match gravity plane to the mount.
static constexpr float ALPHA = 0.98f;
static constexpr float RAD_TO_DEG_F = 57.2958f;
static constexpr uint32_t WATCHDOG_US = 100000;
static constexpr float MAX_PITCH_DEG = 35.0f;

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

struct ArrivalStats {
  float p50Ms;
  float p95Ms;
  float maxMs;
};

static QueueHandle_t packetQueue;
static uint8_t stream[32];
static size_t streamSize = 0;
static std::atomic<uint32_t> packetsOk{0};
static std::atomic<uint32_t> crcErrors{0};
static std::atomic<uint32_t> queueDrops{0};
static uint32_t seqGaps = 0;
static uint16_t previousSeq = 0;
static bool havePacket = false;
static uint64_t lastPacketUs = 0;
static uint32_t intervalsUs[128];
static size_t intervalCount = 0;
static size_t intervalIndex = 0;

static bool havePitch = false;
static float pitch = 0.0f;
static float pitchOffset = 0.0f;
static float rateDps = 0.0f;
static float motorCmd = 0.0f;
static bool fault = true;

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

static bool connectToPhone(const NimBLEAddress& address) {
  if (pClient == nullptr) pClient = NimBLEDevice::createClient();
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

static ArrivalStats arrivalStats() {
  if (intervalCount == 0) return {};
  uint32_t sorted[128];
  std::copy_n(intervalsUs, intervalCount, sorted);
  std::sort(sorted, sorted + intervalCount);
  return {
    sorted[(50 * intervalCount + 99) / 100 - 1] / 1000.0f,
    sorted[(95 * intervalCount + 99) / 100 - 1] / 1000.0f,
    sorted[intervalCount - 1] / 1000.0f
  };
}

static float wrapPitch(float degrees) {
  return remainderf(degrees, 360.0f);
}

static void handlePacket(const Packet& packet) {
  if (havePacket) {
    const uint64_t elapsed = packet.recvUs - lastPacketUs;
    intervalsUs[intervalIndex] = uint32_t(std::min<uint64_t>(elapsed, UINT32_MAX));
    intervalIndex = (intervalIndex + 1) % 128;
    intervalCount = std::min(intervalCount + 1, size_t(128));
    const uint16_t advance = uint16_t(packet.seq - previousSeq);
    if (advance > 1 && advance < 0x8000) seqGaps += advance - 1;
  }
  previousSeq = packet.seq;
  lastPacketUs = packet.recvUs;
  havePacket = true;

  rateDps = (packet.flags & 0x02) ? packet.rateDps : 0.0f;
  if ((packet.flags & 0x04) && (packet.gravityY != 0.0f || packet.gravityZ != 0.0f)) {
    // Use Android's reported gravity signs directly, as the cube viewer does for tilt.
    // With +Y up, this mount's X-axis pitch uses the Y/Z plane. Zero it with BtnA.
    const float pitchAcc = PITCH_SIGN * atan2f(packet.gravityZ, packet.gravityY) * RAD_TO_DEG_F;
    pitch = havePitch ? wrapPitch(pitch + (1.0f - ALPHA) * wrapPitch(pitchAcc - pitch)) : pitchAcc;
    havePitch = true;
  }

  Serial.printf("%u,%llu,%lu,%.3f,%.3f,%lu\n", unsigned(packet.seq),
                static_cast<unsigned long long>(packet.recvUs),
                static_cast<unsigned long>(packet.sensorTsMs), wrapPitch(pitch - pitchOffset),
                rateDps, static_cast<unsigned long>(seqGaps));
}

static float computeMotorCmd(float pitchDeg, float rateDps) {
#if ENABLE_MOTOR_OUTPUT
  // PID gains and actuator integration belong to the hardware-specific controller.
#endif
  (void)pitchDeg;
  (void)rateDps;
  return 0.0f;
}

static void updateDisplay(const char* state) {
  const ArrivalStats stats = arrivalStats();
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setCursor(0, 0);
  M5.Display.printf("BLE %s\nPackets %lu\nGaps %lu CRC %lu\n",
                    state, static_cast<unsigned long>(packetsOk.load()),
                    static_cast<unsigned long>(seqGaps), static_cast<unsigned long>(crcErrors.load()));
  if (intervalCount > 0) {
    M5.Display.printf("p50/p95/max (ms)\n%.1f / %.1f / %.1f\n",
                      stats.p50Ms, stats.p95Ms, stats.maxMs);
  } else {
    M5.Display.println("Intervals --");
  }
  M5.Display.printf("Pitch %.1f deg\nFault %s\n", wrapPitch(pitch - pitchOffset), fault ? "YES" : "no");
}

void setup() {
  M5.begin(M5.config());
  M5.Display.setTextSize(1);
  Serial.begin(921600);
  Serial.println("seq,recv_us,sensor_ts_ms,pitch_deg,rate_dps,seq_gaps_total");
  packetQueue = xQueueCreate(256, sizeof(Packet));
  if (packetQueue == nullptr) {
    Serial.println("# Failed to allocate packet queue");
    updateDisplay("unavailable");
    return;
  }

  NimBLEDevice::init("");
  NimBLEDevice::setMTU(517);
  auto* scan = NimBLEDevice::getScan();
  scan->setScanCallbacks(&scanCallbacks, false);
  scan->setActiveScan(true);
  scan->setMaxResults(0);
}

void loop() {
  if (packetQueue == nullptr) {
    delay(200);
    return;
  }
  static bool subscribed = false;
  static uint32_t predictionUs = micros();
  static uint32_t displayMs = millis() - 200;
  static uint32_t scanRetryMs = millis();
  M5.update();

  const uint32_t nowUs = micros();
  const uint32_t dtUs = nowUs - predictionUs;
  if (dtUs >= 5000) {
    predictionUs = nowUs;
    if (havePitch && esp_timer_get_time() - lastPacketUs <= WATCHDOG_US) {
      pitch = wrapPitch(pitch + rateDps * (dtUs * 1e-6f));
    }
  }

  subscribed = subscribed && pClient->isConnected();
  if (subscribed) {
    Packet packet;
    // Bound the work per iteration even if the producer stays ahead of Serial.
    for (size_t i = 0; i < 256 && xQueueReceive(packetQueue, &packet, 0) == pdTRUE; ++i) {
      handlePacket(packet);
    }
    static uint32_t statsMs = 0;
    if (millis() - statsMs >= 5000) {
      statsMs = millis();
      Serial.printf("# stats ok=%lu gaps=%lu crc=%lu queue_drops=%lu qdepth=%u interval=%u\n",
                    static_cast<unsigned long>(packetsOk.load()),
                    static_cast<unsigned long>(seqGaps),
                    static_cast<unsigned long>(crcErrors.load()),
                    static_cast<unsigned long>(queueDrops.load()),
                    unsigned(uxQueueMessagesWaiting(packetQueue)),
                    unsigned(pClient ? pClient->getConnInfo().getConnInterval() : 0));
    }
  } else {
    if (havePacket) {
      Serial.printf("# disconnected at %llu us\n",
                    static_cast<unsigned long long>(esp_timer_get_time()));
    }
    havePacket = false;
    havePitch = false;
    fault = true;
    motorCmd = 0.0f;
    auto* scan = NimBLEDevice::getScan();
    if (!pClient || !pClient->isConnected()) {
      NimBLEAddress address;
      bool found;
      {
        std::lock_guard<std::mutex> lock(scanMutex);
        found = targetFound;
        if (found) address = targetAddress;
      }
      if (found) {
        scan->stop();
        streamSize = 0;
        xQueueReset(packetQueue);
        subscribed = connectToPhone(address);
        {
          std::lock_guard<std::mutex> lock(scanMutex);
          targetFound = false;
        }
      } else if (!scan->isScanning() && millis() - scanRetryMs >= 1000) {
        scanRetryMs = millis();
        scan->start(0, false, true);
      }
    }
  }

  const bool fresh = havePacket && esp_timer_get_time() - lastPacketUs <= WATCHDOG_US;
  if (fresh && havePitch && M5.BtnA.wasPressed()) pitchOffset = pitch;
  const float pitchDeg = wrapPitch(pitch - pitchOffset);
  fault = !subscribed || !fresh || !havePitch || fabsf(pitchDeg) > MAX_PITCH_DEG;
  motorCmd = fault ? 0.0f : computeMotorCmd(pitchDeg, rateDps);

  if (millis() - displayMs >= 200) {
    displayMs = millis();
    updateDisplay(subscribed ? "connected" : "searching");
  }
  delay(1);
}
