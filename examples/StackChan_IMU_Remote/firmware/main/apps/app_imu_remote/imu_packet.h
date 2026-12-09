/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstddef>
#include <cstdint>

/**
 * @brief Pure (transport-independent) logic for the IMU remote control.
 *
 * Parses the 32-byte binary IMU packet sent by the Android app
 * (tomorrow56/Android_Sensor_BLE `app_for_m5`, Binary IMU mode),
 * estimates phone pitch/roll with a complementary filter, and maps the
 * tilt to StackChan head angles (0.1 degree units).
 *
 * This header intentionally has no ESP-IDF / LVGL dependencies so it can
 * be unit-tested on the host (see firmware/tests/imu_packet_test.cpp).
 */
namespace imu_remote {

inline constexpr size_t kPacketSize = 32;
inline constexpr uint8_t kMagic     = 0xA5;
inline constexpr uint8_t kVersionV1 = 0x01;

struct ImuSample {
    uint16_t seq          = 0;
    uint32_t sensor_ts_ms = 0;
    uint8_t flags         = 0;  // bit0 accel, bit1 gyro, bit2 gravity valid
    float accel_x         = 0.0f;  // m/s^2
    float accel_y         = 0.0f;
    float accel_z         = 0.0f;
    float gyro_x_dps      = 0.0f;  // deg/s
    float gyro_y_dps      = 0.0f;
    float gyro_z_dps      = 0.0f;
    float grav_x          = 0.0f;  // m/s^2
    float grav_y          = 0.0f;
    float grav_z          = 0.0f;
    uint64_t recv_us      = 0;  // stamped by the transport layer, 0 in parse
};

uint16_t crc16_ccitt(const uint8_t* data, size_t len);

/**
 * @brief Parse one 32-byte packet. Returns false on bad magic/version/CRC.
 */
bool parse_packet(const uint8_t* packet, size_t len, ImuSample& out);

/**
 * @brief Byte-stream parser with magic resynchronisation.
 *
 * BLE notifications may fragment or coalesce packets, so bytes are
 * accumulated until a full 32-byte frame starting at 0xA5 is available.
 */
class StreamParser {
public:
    /**
     * @brief Feed raw bytes. Writes up to `max_out` decoded samples.
     * @return Number of samples written.
     */
    size_t feed(const uint8_t* data, size_t len, ImuSample* out, size_t max_out);

    uint32_t packets_ok() const
    {
        return _packets_ok;
    }
    uint32_t crc_errors() const
    {
        return _crc_errors;
    }
    void reset();

private:
    uint8_t _buf[kPacketSize] = {};
    size_t _size              = 0;
    uint32_t _packets_ok      = 0;
    uint32_t _crc_errors      = 0;
};

float wrap180(float degrees);

struct AttitudeConfig {
    float alpha = 0.98f;  // complementary filter weight for gyro prediction
    // Phone held in portrait, screen facing the user:
    //  - pitch_acc = atan2(gz, gy) rises when the top tilts away, which is a
    //    negative rotation about the device X axis.
    //  - roll_acc = atan2(gx, gy) rises for a counter-clockwise tilt seen by
    //    the user, which is a positive rotation about the device Z axis.
    float pitch_rate_sign = -1.0f;
    float roll_rate_sign  = +1.0f;
    // Reject a gravity correction that disagrees with the gyro prediction
    // by more than this in one sample: a real fast rotation is tracked by
    // the prediction, so a large jump is a gravity-estimate glitch.
    float correction_spike_deg = 40.0f;
};

/**
 * @brief Two-axis (pitch/roll) complementary filter with zero calibration.
 *
 * Pitch/roll come from the gravity vector, so there is no yaw drift.
 * Gyro integration only bridges the gap between packets.
 */
class AttitudeFilter {
public:
    explicit AttitudeFilter(AttitudeConfig config = {}) : _config(config)
    {
    }

    void reset();
    void on_sample(const ImuSample& sample);

    bool has_attitude() const
    {
        return _has_attitude;
    }
    float pitch_deg() const
    {
        return _pitch_deg;
    }
    float roll_deg() const
    {
        return _roll_deg;
    }

    /**
     * @brief Start collecting a zero reference from the next samples.
     * Completes after kCalibrationSamples valid samples.
     */
    void begin_calibration();
    bool calibrating() const
    {
        return _calibrating;
    }
    bool calibrated() const
    {
        return _calibrated;
    }
    float pitch_delta_deg() const;
    float roll_delta_deg() const;

    static constexpr int kCalibrationSamples = 100;

private:
    AttitudeConfig _config;
    bool _has_attitude    = false;
    bool _has_prev_ts     = false;
    uint32_t _prev_ts_ms  = 0;
    float _pitch_deg      = 0.0f;
    float _roll_deg       = 0.0f;
    bool _calibrating     = false;
    bool _calibrated      = false;
    int _calib_count      = 0;
    double _calib_pitch_sin = 0.0;
    double _calib_pitch_cos = 0.0;
    double _calib_roll_sin  = 0.0;
    double _calib_roll_cos  = 0.0;
    float _pitch_offset_deg = 0.0f;
    float _roll_offset_deg  = 0.0f;
};

struct MappingConfig {
    float yaw_gain   = 1.0f;  // phone +-45 deg -> head +-45 deg (2.0 was
                              // too sensitive on device, 2026-12-09)
    float pitch_gain = 1.0f;
    // roll right (negative roll delta) -> head right (negative yaw)
    float yaw_sign = +1.0f;
    // Reversed per device check 2026-12-09: with -1 the head moved
    // opposite to the phone's nod direction.
    float pitch_sign = +1.0f;
    int pitch_neutral_tenths = 150;  // level is 30 (Phase 0 measured); 150
                                     // leaves 12 deg down / 55 deg up travel
    int yaw_limit_tenths     = 900;  // official limit is 1280
    int pitch_min_tenths     = 30;  // official limit is 30..870; 30 = level
    int pitch_max_tenths     = 700;
    float deadband_deg       = 2.5f;
};

struct HeadTarget {
    int yaw_tenths   = 0;
    int pitch_tenths = 250;
};

/**
 * @brief Map phone tilt deltas (degrees) to head angles (0.1 degree units).
 */
HeadTarget map_to_head(float pitch_delta_deg, float roll_delta_deg, const MappingConfig& config);

/**
 * @brief Keep a wrapped angle continuous across the +/-180 degree seam.
 *
 * Feed wrapped deltas; the returned value follows the equivalent angle
 * nearest the previous output, so rotating past 180 degrees pins the
 * output at one side instead of flipping its sign.
 */
class AngleUnwrapper {
public:
    float update(float wrapped_deg);
    void reset();

private:
    bool _initialized = false;
    float _value      = 0.0f;
};

/**
 * @brief Move current toward target by at most max_step (same units).
 */
float slew_limit(float current, float target, float max_step);

}  // namespace imu_remote
