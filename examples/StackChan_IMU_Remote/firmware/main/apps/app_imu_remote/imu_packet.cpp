/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "imu_packet.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace imu_remote {

namespace {

constexpr float kRadToDeg = 57.2957795f;
constexpr float kDegToRad = 0.0174532925f;

uint16_t read_u16(const uint8_t* bytes)
{
    return static_cast<uint16_t>(bytes[0]) | (static_cast<uint16_t>(bytes[1]) << 8);
}

int32_t read_i16(const uint8_t* bytes)
{
    const int32_t value = read_u16(bytes);
    return value < 0x8000 ? value : value - 0x10000;
}

float apply_deadband(float degrees, float deadband)
{
    if (degrees > deadband) {
        return degrees - deadband;
    }
    if (degrees < -deadband) {
        return degrees + deadband;
    }
    return 0.0f;
}

}  // namespace

uint16_t crc16_ccitt(const uint8_t* data, size_t len)
{
    uint16_t crc = 0xFFFF;
    for (size_t i = 0; i < len; ++i) {
        crc ^= static_cast<uint16_t>(data[i]) << 8;
        for (int bit = 0; bit < 8; ++bit) {
            crc = (crc & 0x8000) ? static_cast<uint16_t>((crc << 1) ^ 0x1021) : static_cast<uint16_t>(crc << 1);
        }
    }
    return crc;
}

bool parse_packet(const uint8_t* packet, size_t len, ImuSample& out)
{
    if (packet == nullptr || len < kPacketSize) {
        return false;
    }
    if (packet[0] != kMagic || packet[1] != kVersionV1) {
        return false;
    }
    if (crc16_ccitt(packet, 30) != read_u16(packet + 30)) {
        return false;
    }

    out.seq          = read_u16(packet + 2);
    out.sensor_ts_ms = static_cast<uint32_t>(read_u16(packet + 4)) | (static_cast<uint32_t>(read_u16(packet + 6)) << 16);
    out.accel_x      = read_i16(packet + 8) / 256.0f;
    out.accel_y      = read_i16(packet + 10) / 256.0f;
    out.accel_z      = read_i16(packet + 12) / 256.0f;
    out.gyro_x_dps   = read_i16(packet + 14) / 512.0f * kRadToDeg;
    out.gyro_y_dps   = read_i16(packet + 16) / 512.0f * kRadToDeg;
    out.gyro_z_dps   = read_i16(packet + 18) / 512.0f * kRadToDeg;
    out.grav_x       = read_i16(packet + 20) / 256.0f;
    out.grav_y       = read_i16(packet + 22) / 256.0f;
    out.grav_z       = read_i16(packet + 24) / 256.0f;
    out.flags        = packet[26];
    out.recv_us      = 0;
    return true;
}

size_t StreamParser::feed(const uint8_t* data, size_t len, ImuSample* out, size_t max_out)
{
    size_t written = 0;
    for (size_t i = 0; i < len; ++i) {
        if (_size == 0 && data[i] != kMagic) {
            continue;
        }
        _buf[_size++] = data[i];
        if (_size < kPacketSize) {
            continue;
        }

        ImuSample sample;
        if (parse_packet(_buf, kPacketSize, sample)) {
            ++_packets_ok;
            if (written < max_out) {
                out[written++] = sample;
            }
            _size = 0;
        } else {
            if (_buf[1] == kVersionV1) {
                ++_crc_errors;
            }
            // Resynchronise on the next possible magic byte.
            size_t next = 1;
            while (next < _size && _buf[next] != kMagic) {
                ++next;
            }
            _size -= next;
            std::memmove(_buf, _buf + next, _size);
        }
    }
    return written;
}

void StreamParser::reset()
{
    _size         = 0;
    _packets_ok   = 0;
    _crc_errors   = 0;
}

float wrap180(float degrees)
{
    return std::remainder(degrees, 360.0f);
}

void AttitudeFilter::reset()
{
    _has_attitude   = false;
    _has_prev_ts    = false;
    _pitch_deg      = 0.0f;
    _roll_deg       = 0.0f;
    _calibrating    = false;
    _calibrated     = false;
    _calib_count    = 0;
}

void AttitudeFilter::begin_calibration()
{
    _calibrating     = true;
    _calib_count     = 0;
    _calib_pitch_sin = 0.0;
    _calib_pitch_cos = 0.0;
    _calib_roll_sin  = 0.0;
    _calib_roll_cos  = 0.0;
}

void AttitudeFilter::on_sample(const ImuSample& sample)
{
    // Prediction: integrate gyro rates over the sensor-time delta.
    if (_has_attitude && _has_prev_ts && (sample.flags & 0x02)) {
        const int32_t dt_ms = static_cast<int32_t>(sample.sensor_ts_ms - _prev_ts_ms);
        if (dt_ms > 0 && dt_ms <= 50) {
            const float dt_s = dt_ms * 0.001f;
            _pitch_deg       = wrap180(_pitch_deg + _config.pitch_rate_sign * sample.gyro_x_dps * dt_s);
            _roll_deg        = wrap180(_roll_deg + _config.roll_rate_sign * sample.gyro_z_dps * dt_s);
        }
    }
    _prev_ts_ms  = sample.sensor_ts_ms;
    _has_prev_ts = true;

    // Correction: gravity gives absolute pitch/roll.
    if ((sample.flags & 0x04) == 0) {
        return;
    }
    const float grav_norm = std::sqrt(sample.grav_x * sample.grav_x + sample.grav_y * sample.grav_y +
                                      sample.grav_z * sample.grav_z);
    if (grav_norm < 4.0f || grav_norm > 20.0f) {
        return;
    }



    const float pitch_acc = std::atan2(sample.grav_z, sample.grav_y) * kRadToDeg;
    const float roll_acc  = std::atan2(sample.grav_x, sample.grav_y) * kRadToDeg;

    if (!_has_attitude) {
        _pitch_deg    = pitch_acc;
        _roll_deg     = roll_acc;
        _has_attitude = true;
    } else {
        const float gain      = 1.0f - _config.alpha;
        const float pitch_err = wrap180(pitch_acc - _pitch_deg);
        const float roll_err  = wrap180(roll_acc - _roll_deg);
        if (std::fabs(pitch_err) <= _config.correction_spike_deg) {
            _pitch_deg = wrap180(_pitch_deg + gain * pitch_err);
        }
        if (std::fabs(roll_err) <= _config.correction_spike_deg) {
            _roll_deg = wrap180(_roll_deg + gain * roll_err);
        }
    }

    if (_calibrating) {
        _calib_pitch_sin += std::sin(_pitch_deg * kDegToRad);
        _calib_pitch_cos += std::cos(_pitch_deg * kDegToRad);
        _calib_roll_sin += std::sin(_roll_deg * kDegToRad);
        _calib_roll_cos += std::cos(_roll_deg * kDegToRad);
        if (++_calib_count >= kCalibrationSamples) {
            _pitch_offset_deg = static_cast<float>(std::atan2(_calib_pitch_sin, _calib_pitch_cos)) * kRadToDeg;
            _roll_offset_deg  = static_cast<float>(std::atan2(_calib_roll_sin, _calib_roll_cos)) * kRadToDeg;
            _calibrating      = false;
            _calibrated       = true;
        }
    }
}

float AttitudeFilter::pitch_delta_deg() const
{
    return _calibrated ? wrap180(_pitch_deg - _pitch_offset_deg) : 0.0f;
}

float AttitudeFilter::roll_delta_deg() const
{
    return _calibrated ? wrap180(_roll_deg - _roll_offset_deg) : 0.0f;
}

float AngleUnwrapper::update(float wrapped_deg)
{
    if (!_initialized) {
        _value       = wrapped_deg;
        _initialized = true;
        return _value;
    }
    _value += wrap180(wrapped_deg - wrap180(_value));
    return _value;
}

void AngleUnwrapper::reset()
{
    _initialized = false;
    _value       = 0.0f;
}

float slew_limit(float current, float target, float max_step)
{
    const float delta = target - current;
    if (delta > max_step) {
        return current + max_step;
    }
    if (delta < -max_step) {
        return current - max_step;
    }
    return target;
}

HeadTarget map_to_head(float pitch_delta_deg, float roll_delta_deg, const MappingConfig& config)
{
    const float pitch = apply_deadband(pitch_delta_deg, config.deadband_deg);
    const float roll  = apply_deadband(roll_delta_deg, config.deadband_deg);

    HeadTarget target;
    target.yaw_tenths = std::clamp(
        static_cast<int>(std::lround(config.yaw_sign * roll * 10.0f * config.yaw_gain)),
        -config.yaw_limit_tenths, config.yaw_limit_tenths);
    target.pitch_tenths = std::clamp(
        config.pitch_neutral_tenths +
            static_cast<int>(std::lround(config.pitch_sign * pitch * 10.0f * config.pitch_gain)),
        config.pitch_min_tenths, config.pitch_max_tenths);
    return target;
}

}  // namespace imu_remote
