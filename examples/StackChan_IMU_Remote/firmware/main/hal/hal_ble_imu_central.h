/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include <cstdint>
#include <apps/app_imu_remote/imu_packet.h>

/**
 * @brief BLE central that receives binary IMU packets from the phone app.
 *
 * The phone (Android_Sensor_BLE `app_for_m5`, Binary IMU mode) is the
 * peripheral advertising service 0x180A / characteristic 0x2A57.
 * This module scans, connects, subscribes to notifications, parses the
 * 32-byte packets and queues decoded samples for the application.
 *
 * The NimBLE host is initialised on first use. The official peripheral
 * BLE server (`hal_ble.cpp`) and this central share the same host; apps
 * in this firmware end with a warm reboot, so only one of them is
 * initialised per boot in practice. If the host is already synced when
 * start() is called, scanning simply begins.
 */
namespace ble_imu {

struct Stats {
    bool scanning        = false;
    bool connected       = false;
    bool subscribed      = false;
    uint32_t packets_ok  = 0;
    uint32_t crc_errors  = 0;
    uint32_t seq_gaps    = 0;
    uint32_t queue_drops = 0;
    uint16_t conn_interval = 0;  // in 1.25 ms units, 0 if unknown
    uint16_t mtu           = 0;
};

/**
 * @brief Initialise the BLE host (if needed) and start scanning.
 * @return true if scanning/connecting is under way.
 */
bool start();

/**
 * @brief Stop scanning and disconnect. The host task keeps running;
 * the app lifecycle ends with a warm reboot.
 */
void stop();

/**
 * @brief Pop one decoded IMU sample from the queue (non-blocking).
 */
bool pop_sample(imu_remote::ImuSample& out);

Stats stats();

/**
 * @brief Milliseconds since the last valid packet, or UINT32_MAX if none.
 */
uint32_t last_packet_age_ms();

}  // namespace ble_imu
