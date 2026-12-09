/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <apps/app_imu_remote/imu_packet.h>

namespace {

using namespace imu_remote;

void expectTrue(bool condition, const char* label)
{
    if (!condition) {
        std::cerr << label << ": expected true\n";
        std::exit(1);
    }
}

void expectEqual(long actual, long expected, const char* label)
{
    if (actual != expected) {
        std::cerr << label << ": expected " << expected << ", got " << actual << '\n';
        std::exit(1);
    }
}

void expectNear(float actual, float expected, float tolerance, const char* label)
{
    if (std::fabs(actual - expected) > tolerance) {
        std::cerr << label << ": expected " << expected << ", got " << actual << '\n';
        std::exit(1);
    }
}

// Reference vector from Android_Sensor_BLE binary_packet.py --selftest:
// seq=1, ts=123456, accel=(0,9.81,0), gyro=(0.1,-0.2,0), gravity=(0,9.81,0)
const uint8_t kReferencePacket[32] = {0xa5, 0x01, 0x01, 0x00, 0x40, 0xe2, 0x01, 0x00, 0x00, 0x00, 0xcf,
                                      0x09, 0x00, 0x00, 0x33, 0x00, 0x9a, 0xff, 0x00, 0x00, 0x00, 0x00,
                                      0xcf, 0x09, 0x00, 0x00, 0x07, 0x00, 0x02, 0x03, 0xe2, 0xde};

void testParseReferenceVector()
{
    ImuSample sample;
    expectTrue(parse_packet(kReferencePacket, sizeof(kReferencePacket), sample), "parse reference");
    expectEqual(sample.seq, 1, "seq");
    expectEqual(static_cast<long>(sample.sensor_ts_ms), 123456, "sensor_ts_ms");
    expectEqual(sample.flags, 0x07, "flags");
    expectNear(sample.accel_y, 9.8086f, 0.01f, "accel_y");
    expectNear(sample.gyro_x_dps, 5.71f, 0.1f, "gyro_x_dps");
    expectNear(sample.gyro_y_dps, -11.42f, 0.1f, "gyro_y_dps");
    expectNear(sample.grav_y, 9.8086f, 0.01f, "grav_y");

    uint8_t corrupted[32];
    for (size_t i = 0; i < sizeof(corrupted); ++i) {
        corrupted[i] = kReferencePacket[i];
    }
    corrupted[10] ^= 0xFF;
    expectTrue(!parse_packet(corrupted, sizeof(corrupted), sample), "reject bad crc");
}

void testStreamParserResync()
{
    StreamParser parser;
    ImuSample out[4];

    // Garbage prefix, then a packet split across two feeds.
    const uint8_t garbage[3] = {0x00, 0x11, 0x22};
    expectEqual(static_cast<long>(parser.feed(garbage, sizeof(garbage), out, 4)), 0, "garbage yields none");
    expectEqual(static_cast<long>(parser.feed(kReferencePacket, 10, out, 4)), 0, "partial yields none");
    expectEqual(static_cast<long>(parser.feed(kReferencePacket + 10, 22, out, 4)), 1, "completed packet");
    expectEqual(out[0].seq, 1, "stream seq");
    expectEqual(static_cast<long>(parser.packets_ok()), 1, "packets_ok");
    expectEqual(static_cast<long>(parser.crc_errors()), 0, "crc_errors");

    // Two coalesced packets in one feed.
    uint8_t two[64];
    for (size_t i = 0; i < 32; ++i) {
        two[i]      = kReferencePacket[i];
        two[32 + i] = kReferencePacket[i];
    }
    expectEqual(static_cast<long>(parser.feed(two, sizeof(two), out, 4)), 2, "coalesced packets");
    expectEqual(static_cast<long>(parser.packets_ok()), 3, "packets_ok after coalesced");
}

ImuSample makeSample(uint32_t ts_ms, float grav_x, float grav_y, float grav_z, float gyro_x_dps = 0.0f,
                     float gyro_z_dps = 0.0f)
{
    ImuSample sample;
    sample.sensor_ts_ms = ts_ms;
    sample.flags        = 0x07;
    // At rest the accelerometer reads the same vector as gravity.
    sample.accel_x      = grav_x;
    sample.accel_y      = grav_y;
    sample.accel_z      = grav_z;
    sample.grav_x       = grav_x;
    sample.grav_y       = grav_y;
    sample.grav_z       = grav_z;
    sample.gyro_x_dps   = gyro_x_dps;
    sample.gyro_z_dps   = gyro_z_dps;
    return sample;
}

void testAttitudeAndCalibration()
{
    AttitudeFilter filter;
    // Upright portrait: gravity along +Y.
    filter.on_sample(makeSample(0, 0.0f, 9.81f, 0.0f));
    expectTrue(filter.has_attitude(), "has attitude");
    expectNear(filter.pitch_deg(), 0.0f, 0.5f, "upright pitch");
    expectNear(filter.roll_deg(), 0.0f, 0.5f, "upright roll");
    expectNear(filter.pitch_delta_deg(), 0.0f, 0.001f, "delta zero before calibration");

    filter.begin_calibration();
    for (int i = 0; i < AttitudeFilter::kCalibrationSamples; ++i) {
        filter.on_sample(makeSample(10 + i * 10, 0.0f, 9.81f, 0.0f));
    }
    expectTrue(filter.calibrated(), "calibrated");
    expectNear(filter.pitch_delta_deg(), 0.0f, 0.5f, "calibrated pitch delta");
    expectNear(filter.roll_delta_deg(), 0.0f, 0.5f, "calibrated roll delta");

    // Tilt top away by 30 deg: gz = 9.81*sin(30), gy = 9.81*cos(30).
    const float gz = 9.81f * 0.5f;
    const float gy = 9.81f * 0.8660254f;
    for (int i = 0; i < 200; ++i) {
        filter.on_sample(makeSample(2000 + i * 10, 0.0f, gy, gz));
    }
    expectNear(filter.pitch_delta_deg(), 30.0f, 1.0f, "forward tilt pitch delta");

    // Tilt right side down by 20 deg: gx = -9.81*sin(20), gy = 9.81*cos(20).
    const float gx  = -9.81f * 0.3420201f;
    const float gy2 = 9.81f * 0.9396926f;
    for (int i = 0; i < 200; ++i) {
        filter.on_sample(makeSample(5000 + i * 10, gx, gy2, 0.0f));
    }
    expectNear(filter.roll_delta_deg(), -20.0f, 1.0f, "right tilt roll delta");

    // Spike rejection: one sample whose gravity jumps 100 deg away from
    // the gyro prediction must not drag the estimate with it.
    const float gx3 = 9.81f * 0.9848078f;  // roll_acc = +80 deg
    const float gy3 = 9.81f * 0.1736482f;
    filter.on_sample(makeSample(9000, gx3, gy3, 0.0f));
    expectNear(filter.roll_delta_deg(), -20.0f, 1.0f, "single gravity spike rejected");

    // Sustained samples at the new attitude still converge through the
    // gyro path once the error falls inside the spike window: feed the
    // matching gyro rate so prediction walks the estimate over.
    for (int i = 0; i < 170; ++i) {
        filter.on_sample(makeSample(10000 + i * 10, gx3, gy3, 0.0f, 0.0f, 60.0f));
    }
    for (int i = 0; i < 200; ++i) {
        filter.on_sample(makeSample(12000 + i * 10, gx3, gy3, 0.0f));
    }
    expectNear(filter.roll_delta_deg(), 80.0f, 3.0f, "sustained rotation converges");
}

void testUnwrapperAndSlew()
{
    AngleUnwrapper unwrap;
    expectNear(unwrap.update(170.0f), 170.0f, 0.001f, "unwrap init");
    expectNear(unwrap.update(179.0f), 179.0f, 0.001f, "unwrap near seam");
    // Crossing the seam keeps going up instead of flipping to -179.
    expectNear(unwrap.update(-179.0f), 181.0f, 0.001f, "unwrap crosses seam");
    expectNear(unwrap.update(-170.0f), 190.0f, 0.001f, "unwrap continues");
    expectNear(unwrap.update(170.0f), 170.0f, 0.001f, "unwrap returns");
    unwrap.reset();
    expectNear(unwrap.update(-170.0f), -170.0f, 0.001f, "unwrap reset");

    expectNear(slew_limit(0.0f, 100.0f, 40.0f), 40.0f, 0.001f, "slew caps rise");
    expectNear(slew_limit(0.0f, -100.0f, 40.0f), -40.0f, 0.001f, "slew caps fall");
    expectNear(slew_limit(10.0f, 25.0f, 40.0f), 25.0f, 0.001f, "slew passes small step");
}

void testMapping()
{
    MappingConfig config;
    // Neutral: deadband swallows small tilts, pitch at neutral.
    HeadTarget neutral = map_to_head(1.0f, -1.0f, config);
    expectEqual(neutral.yaw_tenths, 0, "neutral yaw");
    expectEqual(neutral.pitch_tenths, config.pitch_neutral_tenths, "neutral pitch");

    // Pitch delta +10 deg -> pitch increases by (10-2.5)*10 = 75
    // (pitch_sign +1 after the 2026-12-09 device check).
    HeadTarget nod = map_to_head(10.0f, 0.0f, config);
    expectEqual(nod.pitch_tenths, config.pitch_neutral_tenths + 75, "pitch up");

    // A larger negative pitch delta hits the lower pitch clamp.
    HeadTarget deep_nod = map_to_head(-25.0f, 0.0f, config);
    expectEqual(deep_nod.pitch_tenths, config.pitch_min_tenths, "deep nod pitch clamp");

    // Phone right tilt -30 deg -> yaw right: (-30+2.5)*10*1 = -275.
    HeadTarget right = map_to_head(0.0f, -30.0f, config);
    expectEqual(right.yaw_tenths, -275, "right yaw");

    // Clamps (yaw needs >92.5 deg of roll to saturate at gain 1.0).
    HeadTarget extreme = map_to_head(90.0f, 120.0f, config);
    expectEqual(extreme.yaw_tenths, config.yaw_limit_tenths, "yaw clamp");
    expectEqual(extreme.pitch_tenths, config.pitch_max_tenths, "pitch clamp");
}

}  // namespace

int main()
{
    testParseReferenceVector();
    testStreamParserResync();
    testAttitudeAndCalibration();
    testUnwrapperAndSlew();
    testMapping();
    return 0;
}
