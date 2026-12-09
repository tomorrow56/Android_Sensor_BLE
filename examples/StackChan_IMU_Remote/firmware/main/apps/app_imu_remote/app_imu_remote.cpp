/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "app_imu_remote.h"
#include <algorithm>
#include <cmath>
#include <hal/hal.h>
#include <hal/hal_ble_imu_central.h>
#include <mooncake.h>
#include <mooncake_log.h>
#include <assets/assets.h>
#include <smooth_lvgl.hpp>
#include <stackchan/stackchan.h>
#include <apps/common/common.h>

using namespace mooncake;
using namespace smooth_ui_toolkit::lvgl_cpp;
using namespace stackchan;

namespace {

// Motion command period and smoothing. The official Servo layer already
// smooths with spring physics at 50 Hz, so 25 Hz targets are enough.
constexpr uint32_t kMotionPeriodMs    = 40;
constexpr float kSmoothTauMs          = 120.0f;
constexpr int kMotionSpeed            = 500;
// Slew limits per 40 ms motion tick (0.1 deg units): cap how fast the
// commanded head angle may move so a sudden tilt jump becomes a ramp
// instead of a slam (2026-12-09 device feedback).
constexpr float kYawSlewTenthsPerTick   = 40.0f;  // 100 deg/s
constexpr float kPitchSlewTenthsPerTick = 30.0f;  // 75 deg/s
// Clamp unwrapped tilt inputs so rotating the phone past the useful
// range pins the head at its limit instead of flipping across the seam.
constexpr float kRollInputClampDeg  = 75.0f;
constexpr float kPitchInputClampDeg = 60.0f;
constexpr int kHomeSpeed              = 300;
constexpr uint32_t kHoldMs            = 300;   // keep position without packets
constexpr uint32_t kHomeAfterMs       = 1000;  // return home after this gap
constexpr uint32_t kSweepStartDelayMs = 3000;  // pitch sweep when unconnected
constexpr uint32_t kSweepStepMs       = 2000;
constexpr int kPitchSweepTenths[]     = {30, 150, 250, 350, 450, 550, 650, 750, 870};
constexpr size_t kPitchSweepCount     = sizeof(kPitchSweepTenths) / sizeof(kPitchSweepTenths[0]);

}  // namespace

AppImuRemote::AppImuRemote()
{
    setAppInfo().name = "IMU.REMOTE";
    static auto icon  = assets::get_image("icon_controller.bin");
    setAppInfo().icon = (void*)&icon;
    static uint32_t theme_color = 0x5B8DEF;
    setAppInfo().userData       = (void*)&theme_color;
}

void AppImuRemote::onCreate()
{
    mclog::tagInfo(getAppInfo().name, "on create");
}

void AppImuRemote::onOpen()
{
    mclog::tagInfo(getAppInfo().name, "on open");

    _pitch_unwrap.reset();
    _roll_unwrap.reset();
    _filter.reset();
    _smooth_yaw_tenths    = 0.0f;
    _smooth_pitch_tenths  = static_cast<float>(_mapping.pitch_neutral_tenths);
    _was_subscribed       = false;
    _calibration_started  = false;
    _holding_home         = false;
    _sweep_index          = -1;
    _sweep_start_tick     = GetHAL().millis();
    _interval_count       = 0;
    _prev_recv_us         = 0;

    _ble_ready = ble_imu::start();

    // Recalibrate on head press (in addition to screen tap).
    _head_pet_signal_id = GetHAL().onHeadPetGesture.connect([this](HeadPetGesture gesture) {
        if (gesture == HeadPetGesture::Press) {
            _recalibrate_requested = true;
        }
    });

    LvglLockGuard lock;

    auto& stackchan = GetStackChan();
    auto avatar     = std::make_unique<avatar::DefaultAvatar>();
    avatar->init(lv_screen_active());
    avatar->getPanel()->onClick().connect([this]() { _recalibrate_requested = true; });
    stackchan.attachAvatar(std::move(avatar));

    stackchan.clearModifiers();
    stackchan.addModifier(std::make_unique<BreathModifier>());
    stackchan.addModifier(std::make_unique<BlinkModifier>());

    // Prevent jitter from angle re-sync and pitch droop from torque release
    // while tracking.
    stackchan.motion().setAutoAngleSyncEnabled(false);
    stackchan.motion().setAutoTorqueReleaseEnabled(false);
    stackchan.motion().moveWithSpeed(0, _mapping.pitch_neutral_tenths, kHomeSpeed);

    _status_label = std::make_unique<Label>(lv_screen_active());
    _status_label->setTextFont(&lv_font_montserrat_16);
    _status_label->setTextColor(lv_color_hex(0xFFFFFF));
    _status_label->setBgColor(lv_color_hex(0x000000));
    _status_label->setBgOpa(140);
    _status_label->setPaddingAll(6);
    _status_label->align(LV_ALIGN_BOTTOM_LEFT, 6, -34);
    _status_label->setText("IMU.REMOTE starting...");

    view::create_home_indicator([&]() { close(); }, 0x9DB9F2, 0x1D2A4A);
    view::create_status_bar(0x9DB9F2, 0x1D2A4A);
    if (!_ble_ready) {
        view::pop_a_toast("BLE start failed.\nExit and retry.", view::ToastType::Error);
    }
}

void AppImuRemote::request_recalibration()
{
    _pitch_unwrap.reset();
    _roll_unwrap.reset();
    _filter.begin_calibration();
    _calibration_started = true;
    view::pop_a_toast("Calibrating...\nHold the phone still.", view::ToastType::Info, 2000);
    mclog::tagInfo(getAppInfo().name, "calibration started");
}

void AppImuRemote::on_disconnected()
{
    _pitch_unwrap.reset();
    _roll_unwrap.reset();
    _filter.reset();
    _calibration_started = false;
    _holding_home        = false;
    _sweep_index         = -1;
    _sweep_start_tick    = GetHAL().millis();
    auto& motion         = GetStackChan().motion();
    motion.moveWithSpeed(0, _mapping.pitch_neutral_tenths, kHomeSpeed);
    _smooth_yaw_tenths   = 0.0f;
    _smooth_pitch_tenths = static_cast<float>(_mapping.pitch_neutral_tenths);
    view::pop_a_toast("Phone disconnected.", view::ToastType::Warning, 2000);
    mclog::tagInfo(getAppInfo().name, "disconnected, returning home");
}

void AppImuRemote::handle_samples()
{
    imu_remote::ImuSample sample;
    for (int i = 0; i < 64 && ble_imu::pop_sample(sample); ++i) {
        if (_prev_recv_us != 0 && sample.recv_us > _prev_recv_us) {
            const uint64_t interval = sample.recv_us - _prev_recv_us;
            _intervals_us[_interval_index] = static_cast<uint32_t>(std::min<uint64_t>(interval, UINT32_MAX));
            _interval_index = (_interval_index + 1) % 128;
            _interval_count = std::min(_interval_count + 1, size_t(128));
        }
        _prev_recv_us     = sample.recv_us;
        _last_sample_tick = GetHAL().millis();
        _holding_home     = false;

        _filter.on_sample(sample);

        if (!_calibration_started && _filter.has_attitude()) {
            request_recalibration();
        }

        // Decimated CSV log for latency/attitude analysis (20 Hz).
        if ((_sample_counter++ % 5) == 0) {
            mclog::info("imu,{},{},{:.2f},{:.2f},{:.2f},{:.2f}", sample.seq,
                        static_cast<unsigned long>(sample.sensor_ts_ms), _filter.pitch_deg(), _filter.roll_deg(),
                        _filter.pitch_delta_deg(), _filter.roll_delta_deg());
        }
    }
}

void AppImuRemote::update_motion()
{
    const uint32_t now = GetHAL().millis();
    if (now - _last_motion_tick < kMotionPeriodMs) {
        return;
    }
    const float dt_ms    = static_cast<float>(now - _last_motion_tick);
    _last_motion_tick    = now;
    auto& motion         = GetStackChan().motion();
    const uint32_t age_ms = ble_imu::last_packet_age_ms();

    if (_filter.calibrated() && age_ms < kHoldMs) {
        const float pitch_in = std::clamp(_pitch_unwrap.update(_filter.pitch_delta_deg()),
                                          -kPitchInputClampDeg, kPitchInputClampDeg);
        const float roll_in  = std::clamp(_roll_unwrap.update(_filter.roll_delta_deg()),
                                          -kRollInputClampDeg, kRollInputClampDeg);
        const auto target    = imu_remote::map_to_head(pitch_in, roll_in, _mapping);
        const float alpha    = dt_ms / (kSmoothTauMs + dt_ms);
        const float yaw_next = _smooth_yaw_tenths +
                               (static_cast<float>(target.yaw_tenths) - _smooth_yaw_tenths) * alpha;
        const float pitch_next = _smooth_pitch_tenths +
                                 (static_cast<float>(target.pitch_tenths) - _smooth_pitch_tenths) * alpha;
        _smooth_yaw_tenths   = imu_remote::slew_limit(_smooth_yaw_tenths, yaw_next, kYawSlewTenthsPerTick);
        _smooth_pitch_tenths = imu_remote::slew_limit(_smooth_pitch_tenths, pitch_next, kPitchSlewTenthsPerTick);
        motion.moveWithSpeed(static_cast<int>(std::lround(_smooth_yaw_tenths)),
                             static_cast<int>(std::lround(_smooth_pitch_tenths)), kMotionSpeed);
        return;
    }

    if (age_ms >= kHomeAfterMs && !_holding_home) {
        _holding_home = true;
        motion.moveWithSpeed(0, _mapping.pitch_neutral_tenths, kHomeSpeed);
        _smooth_yaw_tenths   = 0.0f;
        _smooth_pitch_tenths = static_cast<float>(_mapping.pitch_neutral_tenths);
    }
}

void AppImuRemote::run_pitch_sweep()
{
    // Phase 0 helper: while no phone is connected, step the pitch through
    // candidate values so the level (straight-ahead) value can be read off
    // the screen and recorded as pitch_neutral_tenths.
    const uint32_t now = GetHAL().millis();
    if (now - _sweep_start_tick < kSweepStartDelayMs) {
        return;
    }
    const int index = static_cast<int>((now - _sweep_start_tick - kSweepStartDelayMs) / kSweepStepMs) %
                      static_cast<int>(kPitchSweepCount);
    if (index == _sweep_index) {
        return;
    }
    _sweep_index = index;
    GetStackChan().motion().moveWithSpeed(0, kPitchSweepTenths[index], kHomeSpeed);
    mclog::tagInfo(getAppInfo().name, "pitch sweep: {}", kPitchSweepTenths[index]);
}

void AppImuRemote::update_status_label()
{
    const uint32_t now = GetHAL().millis();
    if (now - _last_label_tick < 200) {
        return;
    }
    _last_label_tick = now;

    const auto stats = ble_imu::stats();
    float p95_ms     = 0.0f;
    if (_interval_count > 0) {
        uint32_t sorted[128];
        std::copy_n(_intervals_us, _interval_count, sorted);
        std::sort(sorted, sorted + _interval_count);
        p95_ms = sorted[(95 * _interval_count + 99) / 100 - 1] / 1000.0f;
    }

    std::string text;
    if (!stats.subscribed) {
        text = fmt::format("BLE: {}\nPITCH TEST {} (0.1deg)\nStart phone Binary IMU",
                           stats.connected ? "connecting" : "searching",
                           _sweep_index >= 0 ? kPitchSweepTenths[_sweep_index] : _mapping.pitch_neutral_tenths);
    } else if (_filter.calibrating()) {
        text = "Calibrating...\nHold the phone still";
    } else if (_filter.calibrated()) {
        // Tracking: keep the face clean; sensor values stay in the log.
        _status_label->setHidden(true);
        text.clear();
    } else {
        text = "BLE connected\nwaiting for IMU...";
    }
    if (!text.empty()) {
        _status_label->setHidden(false);
        _status_label->setText(text);
    }

    if (now - _last_log_tick >= 1000) {
        _last_log_tick = now;
        mclog::tagInfo(getAppInfo().name,
                       "ble sub={} pkts={} gaps={} crc={} drops={} itvl={} mtu={} p95={:.1f}ms pitch={:.2f} "
                       "roll={:.2f}",
                       stats.subscribed, stats.packets_ok, stats.seq_gaps, stats.crc_errors, stats.queue_drops,
                       stats.conn_interval, stats.mtu, p95_ms, _filter.pitch_delta_deg(), _filter.roll_delta_deg());
    }
}

void AppImuRemote::onRunning()
{
    LvglLockGuard lock;

    const auto stats = ble_imu::stats();
    if (stats.subscribed && !_was_subscribed) {
        mclog::tagInfo(getAppInfo().name, "phone subscribed");
        view::pop_a_toast("Phone connected.\nHold it neutral.", view::ToastType::Info, 2000);
    } else if (!stats.subscribed && _was_subscribed) {
        on_disconnected();
    }
    _was_subscribed = stats.subscribed;

    if (_recalibrate_requested) {
        _recalibrate_requested = false;
        if (stats.subscribed && _filter.has_attitude()) {
            request_recalibration();
        }
    }

    handle_samples();

    if (stats.subscribed) {
        update_motion();
    } else {
        run_pitch_sweep();
    }

    GetStackChan().update();
    update_status_label();
    view::update_home_indicator();
    view::update_status_bar();
}

void AppImuRemote::onClose()
{
    mclog::tagInfo(getAppInfo().name, "on close");

    ble_imu::stop();
    if (_head_pet_signal_id >= 0) {
        GetHAL().onHeadPetGesture.disconnect(_head_pet_signal_id);
        _head_pet_signal_id = -1;
    }

    {
        LvglLockGuard lock;
        auto& motion = GetStackChan().motion();
        motion.setAutoTorqueReleaseEnabled(true);
        motion.setAutoAngleSyncEnabled(true);
        _status_label.reset();
        view::destroy_home_indicator();
        view::destroy_status_bar();
    }

    // Install order index: AiAgent 0, Avatar 1, Espnow 2, AppCenter 3,
    // Ezdata 4, Dance 5, Setup 6, ImuRemote 7.
    GetHAL().requestWarmReboot(7);
}
