/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <memory>
#include <mooncake.h>
#include <smooth_lvgl.hpp>
#include <smooth_ui_toolkit.hpp>
#include <uitk/short_namespace.hpp>
#include "imu_packet.h"

/**
 * @brief IMU.REMOTE: drive the head with the phone's tilt over BLE.
 *
 * Receives the 32-byte binary IMU packets from the Android app
 * (app_for_m5 Binary IMU mode) as a BLE central and maps phone
 * pitch/roll to head pitch/yaw. The official avatar face stays on
 * screen; voice (XiaoZhi) remains available from the launcher.
 */
class AppImuRemote : public mooncake::AppAbility {
public:
    AppImuRemote();

    void onCreate() override;
    void onOpen() override;
    void onRunning() override;
    void onClose() override;

private:
    void handle_samples();
    void update_motion();
    void update_status_label();
    void run_pitch_sweep();
    void request_recalibration();
    void on_disconnected();

    imu_remote::AttitudeFilter _filter;
    imu_remote::MappingConfig _mapping;
    imu_remote::AngleUnwrapper _pitch_unwrap;
    imu_remote::AngleUnwrapper _roll_unwrap;
    float _smooth_yaw_tenths   = 0.0f;
    float _smooth_pitch_tenths = 250.0f;
    bool _ble_ready            = false;
    bool _was_subscribed       = false;
    bool _calibration_started  = false;
    bool _recalibrate_requested = false;
    bool _holding_home         = false;
    int _head_pet_signal_id    = -1;

    uint32_t _last_motion_tick   = 0;
    uint32_t _last_label_tick    = 0;
    uint32_t _last_log_tick      = 0;
    uint32_t _last_sample_tick   = 0;
    uint32_t _sweep_start_tick   = 0;
    int _sweep_index             = -1;
    uint32_t _sample_counter     = 0;

    // Arrival interval statistics (microseconds, ring buffer)
    uint32_t _intervals_us[128] = {};
    size_t _interval_count      = 0;
    size_t _interval_index      = 0;
    uint64_t _prev_recv_us      = 0;

    std::unique_ptr<uitk::lvgl_cpp::Label> _status_label;
};
