/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 *
 * SPDX-License-Identifier: MIT
 */
#include "hal_ble_imu_central.h"
#include <atomic>
#include <cstring>
#include <esp_log.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <host/ble_gap.h>
#include <host/ble_gatt.h>
#include <host/ble_hs.h>
#include <host/ble_hs_adv.h>
#include <host/ble_hs_id.h>
#include <host/ble_store.h>
#include <host/util/util.h>
#include <nimble/nimble_port.h>
#include <nimble/nimble_port_freertos.h>

// Declared locally like the ESP-IDF blecent example: the NimBLE store
// config header does not export this prototype.
extern "C" void ble_store_config_init(void);

namespace ble_imu {

namespace {

const char* kTag = "HAL-BLE-IMU";

// Phone peripheral: service 0000180A-0000-1000-8000-00805F9B34FB,
// characteristic 00002A57-0000-1000-8000-00805F9B34FB (notify).
const ble_uuid128_t kServiceUuid = BLE_UUID128_INIT(0xfb, 0x34, 0x9b, 0x5f, 0x80, 0x00, 0x00, 0x80, 0x00, 0x10, 0x00,
                                                    0x00, 0x0a, 0x18, 0x00, 0x00);
const ble_uuid128_t kCharUuid    = BLE_UUID128_INIT(0xfb, 0x34, 0x9b, 0x5f, 0x80, 0x00, 0x00, 0x80, 0x00, 0x10, 0x00,
                                                    0x00, 0x57, 0x2a, 0x00, 0x00);
const ble_uuid16_t kCccdUuid     = BLE_UUID16_INIT(0x2902);

QueueHandle_t _queue            = nullptr;
imu_remote::StreamParser _parser;
std::atomic<bool> _running{false};
std::atomic<bool> _host_synced{false};
std::atomic<bool> _scanning{false};
std::atomic<bool> _connecting{false};
std::atomic<bool> _subscribed{false};
std::atomic<uint32_t> _seq_gaps{0};
std::atomic<uint32_t> _queue_drops{0};
std::atomic<uint16_t> _conn_interval{0};
std::atomic<uint16_t> _mtu{0};
std::atomic<int64_t> _last_packet_us{0};

uint16_t _conn_handle    = BLE_HS_CONN_HANDLE_NONE;
uint8_t _own_addr_type   = BLE_OWN_ADDR_PUBLIC;
uint16_t _svc_start      = 0;
uint16_t _svc_end        = 0;
uint16_t _chr_val_handle = 0;
uint16_t _cccd_handle    = 0;
bool _have_prev_seq      = false;
uint16_t _prev_seq       = 0;

int gap_event(struct ble_gap_event* event, void* arg);
int on_mtu(uint16_t conn_handle, const struct ble_gatt_error* error, uint16_t mtu, void* arg);
int on_disc_svc(uint16_t conn_handle, const struct ble_gatt_error* error, const struct ble_gatt_svc* service,
                void* arg);
int on_disc_chr(uint16_t conn_handle, const struct ble_gatt_error* error, const struct ble_gatt_chr* chr, void* arg);
int on_disc_dsc(uint16_t conn_handle, const struct ble_gatt_error* error, uint16_t chr_val_handle,
                const struct ble_gatt_dsc* dsc, void* arg);
int on_write_cccd(uint16_t conn_handle, const struct ble_gatt_error* error, struct ble_gatt_attr* attr, void* arg);

void start_scan()
{
    if (!_running.load() || _conn_handle != BLE_HS_CONN_HANDLE_NONE || _connecting.load()) {
        return;
    }
    if (ble_gap_disc_active()) {
        return;
    }
    struct ble_gap_disc_params params = {};
    params.itvl                       = 0x0060;  // 60 ms
    params.window                     = 0x0030;  // 30 ms
    params.filter_policy              = BLE_HCI_SCAN_FILT_NO_WL;
    params.limited                    = 0;
    params.passive                    = 0;  // active scan (need scan response too)
    params.filter_duplicates          = 0;

    const int rc = ble_gap_disc(_own_addr_type, BLE_HS_FOREVER, &params, gap_event, nullptr);
    if (rc == 0) {
        _scanning.store(true);
        ESP_LOGI(kTag, "scanning for phone IMU service");
    } else {
        ESP_LOGW(kTag, "ble_gap_disc failed: %d", rc);
    }
}

void connect_to(const ble_addr_t& addr)
{
    _connecting.store(true);
    struct ble_gap_conn_params params = {};
    params.scan_itvl                  = 0x0010;
    params.scan_window                = 0x0010;
    params.itvl_min                   = 6;    // 7.5 ms
    params.itvl_max                   = 12;   // 15 ms
    params.latency                    = 0;
    params.supervision_timeout        = 400;  // 4 s
    params.min_ce_len                 = 0;
    params.max_ce_len                 = 0;

    const int rc = ble_gap_connect(_own_addr_type, &addr, 10000, &params, gap_event, nullptr);
    if (rc != 0) {
        ESP_LOGW(kTag, "ble_gap_connect failed: %d", rc);
        _connecting.store(false);
        start_scan();
    }
}

uint32_t _adv_seen = 0;

bool advertises_imu_service(const uint8_t* data, uint8_t length)
{
    struct ble_hs_adv_fields fields;
    if (ble_hs_adv_parse_fields(&fields, data, length) != 0) {
        return false;
    }
    // Diagnostic: log the first advertisements seen and then one per
    // second, so a non-matching phone advertisement is visible in the log.
    ++_adv_seen;
    if (_adv_seen <= 10 || (_adv_seen % 100) == 0) {
        ESP_LOGI(kTag, "adv #%lu len=%u uuid128=%u uuid16=%u name_len=%u",
                 static_cast<unsigned long>(_adv_seen), length,
                 fields.num_uuids128, fields.num_uuids16,
                 fields.name_len);
    }
    for (uint8_t i = 0; i < fields.num_uuids128; ++i) {
        if (ble_uuid_cmp(&fields.uuids128[i].u, &kServiceUuid.u) == 0) {
            return true;
        }
    }
    for (uint8_t i = 0; i < fields.num_uuids16; ++i) {
        if (fields.uuids16[i].value == 0x180A) {
            return true;
        }
    }
    return false;
}

void handle_notify(const struct os_mbuf* om)
{
    uint8_t flat[512];
    const uint16_t len = OS_MBUF_PKTLEN(om);
    if (len == 0 || len > sizeof(flat)) {
        return;
    }
    if (os_mbuf_copydata(om, 0, len, flat) != 0) {
        return;
    }

    imu_remote::ImuSample samples[4];
    const size_t count = _parser.feed(flat, len, samples, 4);
    const int64_t now_us = esp_timer_get_time();
    for (size_t i = 0; i < count; ++i) {
        samples[i].recv_us = static_cast<uint64_t>(now_us);
        if (_have_prev_seq) {
            const uint16_t advance = static_cast<uint16_t>(samples[i].seq - _prev_seq);
            if (advance > 1 && advance < 0x8000) {
                _seq_gaps.fetch_add(advance - 1);
            }
        }
        _prev_seq      = samples[i].seq;
        _have_prev_seq = true;
        _last_packet_us.store(now_us);
        if (_queue == nullptr || xQueueSend(_queue, &samples[i], 0) != pdTRUE) {
            _queue_drops.fetch_add(1);
        }
    }
}

int gap_event(struct ble_gap_event* event, void* arg)
{
    (void)arg;
    switch (event->type) {
        case BLE_GAP_EVENT_DISC: {
            if (_conn_handle != BLE_HS_CONN_HANDLE_NONE || _connecting.load()) {
                return 0;
            }
            const auto& disc = event->disc;
            if (advertises_imu_service(disc.data, disc.length_data)) {
                ESP_LOGI(kTag, "found phone IMU peripheral, rssi=%d", disc.rssi);
                ble_gap_disc_cancel();
                _scanning.store(false);
                connect_to(disc.addr);
            }
            return 0;
        }
#if MYNEWT_VAL(BLE_EXT_ADV)
        case BLE_GAP_EVENT_EXT_DISC: {
            if (_conn_handle != BLE_HS_CONN_HANDLE_NONE || _connecting.load()) {
                return 0;
            }
            const auto& disc = event->ext_disc;
            if (advertises_imu_service(disc.data, disc.length_data)) {
                ESP_LOGI(kTag, "found phone IMU peripheral (ext), rssi=%d", disc.rssi);
                ble_gap_disc_cancel();
                _scanning.store(false);
                connect_to(disc.addr);
            }
            return 0;
        }
#endif
        case BLE_GAP_EVENT_DISC_COMPLETE:
            _scanning.store(false);
            start_scan();
            return 0;

        case BLE_GAP_EVENT_CONNECT:
            _connecting.store(false);
            if (event->connect.status != 0) {
                ESP_LOGW(kTag, "connect failed: %d", event->connect.status);
                start_scan();
                return 0;
            }
            _conn_handle = event->connect.conn_handle;
            ESP_LOGI(kTag, "connected, handle=%u", _conn_handle);
            {
                struct ble_gap_conn_desc desc;
                if (ble_gap_conn_find(_conn_handle, &desc) == 0) {
                    _conn_interval.store(desc.conn_itvl);
                    ESP_LOGI(kTag, "conn interval=%u (x1.25ms)", desc.conn_itvl);
                }
            }
            ble_gattc_exchange_mtu(_conn_handle, on_mtu, nullptr);
            return 0;

        case BLE_GAP_EVENT_DISCONNECT:
            ESP_LOGI(kTag, "disconnected, reason=%d", event->disconnect.reason);
            _conn_handle    = BLE_HS_CONN_HANDLE_NONE;
            _svc_start      = 0;
            _svc_end        = 0;
            _chr_val_handle = 0;
            _cccd_handle    = 0;
            _have_prev_seq  = false;
            _subscribed.store(false);
            _conn_interval.store(0);
            _mtu.store(0);
            start_scan();
            return 0;

        case BLE_GAP_EVENT_CONN_UPDATE:
            if (event->conn_update.status == 0) {
                struct ble_gap_conn_desc desc;
                if (ble_gap_conn_find(event->conn_update.conn_handle, &desc) == 0) {
                    _conn_interval.store(desc.conn_itvl);
                    ESP_LOGI(kTag, "conn updated, interval=%u (x1.25ms)", desc.conn_itvl);
                }
            }
            return 0;

        case BLE_GAP_EVENT_MTU:
            _mtu.store(event->mtu.value);
            ESP_LOGI(kTag, "mtu=%u", event->mtu.value);
            return 0;

        case BLE_GAP_EVENT_NOTIFY_RX:
            if (event->notify_rx.attr_handle == _chr_val_handle && event->notify_rx.om != nullptr) {
                handle_notify(event->notify_rx.om);
            }
            return 0;

        case BLE_GAP_EVENT_REPEAT_PAIRING: {
            struct ble_gap_conn_desc desc;
            if (ble_gap_conn_find(event->repeat_pairing.conn_handle, &desc) == 0) {
                ble_store_util_delete_peer(&desc.peer_id_addr);
            }
            return BLE_GAP_REPEAT_PAIRING_RETRY;
        }

        default:
            return 0;
    }
}

int on_mtu(uint16_t conn_handle, const struct ble_gatt_error* error, uint16_t mtu, void* arg)
{
    (void)arg;
    ESP_LOGI(kTag, "mtu exchange status=%u mtu=%u", error->status, mtu);
    const int rc = ble_gattc_disc_svc_by_uuid(conn_handle, &kServiceUuid.u, on_disc_svc, nullptr);
    if (rc != 0) {
        ESP_LOGW(kTag, "disc_svc_by_uuid failed: %d", rc);
    }
    return 0;
}

int on_disc_svc(uint16_t conn_handle, const struct ble_gatt_error* error, const struct ble_gatt_svc* service,
                void* arg)
{
    (void)arg;
    if (error->status == BLE_HS_EDONE) {
        if (_svc_start == 0) {
            ESP_LOGW(kTag, "IMU service not found");
            ble_gap_terminate(conn_handle, BLE_ERR_REM_USER_CONN_TERM);
            return 0;
        }
        const int rc = ble_gattc_disc_all_chrs(conn_handle, _svc_start, _svc_end, on_disc_chr, nullptr);
        if (rc != 0) {
            ESP_LOGW(kTag, "disc_all_chrs failed: %d", rc);
        }
        return 0;
    }
    if (error->status != 0) {
        ESP_LOGW(kTag, "svc discovery error: %u", error->status);
        return 0;
    }
    if (service != nullptr) {
        _svc_start = service->start_handle;
        _svc_end   = service->end_handle;
        ESP_LOGI(kTag, "service handles %u..%u", _svc_start, _svc_end);
    }
    return 0;
}

int on_disc_chr(uint16_t conn_handle, const struct ble_gatt_error* error, const struct ble_gatt_chr* chr, void* arg)
{
    (void)arg;
    if (error->status == BLE_HS_EDONE) {
        if (_chr_val_handle == 0) {
            ESP_LOGW(kTag, "IMU characteristic not found");
            ble_gap_terminate(conn_handle, BLE_ERR_REM_USER_CONN_TERM);
            return 0;
        }
        const int rc = ble_gattc_disc_all_dscs(conn_handle, _chr_val_handle, _svc_end, on_disc_dsc, nullptr);
        if (rc != 0) {
            ESP_LOGW(kTag, "disc_all_dscs failed: %d", rc);
        }
        return 0;
    }
    if (error->status != 0) {
        ESP_LOGW(kTag, "chr discovery error: %u", error->status);
        return 0;
    }
    if (chr != nullptr) {
        // Android exposes the base-UUID characteristic as a 16-bit UUID
        // (0x2A57); ble_uuid_cmp() never matches across UUID types, so
        // accept both the 16-bit form and the full 128-bit form.
        const bool is_imu_chr = ble_uuid_cmp(&chr->uuid.u, &kCharUuid.u) == 0 ||
                                (chr->uuid.u.type == BLE_UUID_TYPE_16 &&
                                 BLE_UUID16(&chr->uuid.u)->value == 0x2A57);
        ESP_LOGI(kTag, "chr val_handle=%u uuid_type=%u uuid16=0x%04x properties=0x%02x%s",
                 chr->val_handle, chr->uuid.u.type,
                 chr->uuid.u.type == BLE_UUID_TYPE_16 ? BLE_UUID16(&chr->uuid.u)->value : 0,
                 chr->properties, is_imu_chr ? " <- IMU" : "");
        if (is_imu_chr) {
            _chr_val_handle = chr->val_handle;
        }
    }
    return 0;
}

int on_disc_dsc(uint16_t conn_handle, const struct ble_gatt_error* error, uint16_t chr_val_handle,
                const struct ble_gatt_dsc* dsc, void* arg)
{
    (void)arg;
    (void)chr_val_handle;
    if (error->status == BLE_HS_EDONE) {
        if (_cccd_handle == 0) {
            ESP_LOGW(kTag, "CCCD not found");
            ble_gap_terminate(conn_handle, BLE_ERR_REM_USER_CONN_TERM);
            return 0;
        }
        const uint8_t enable_notify[2] = {0x01, 0x00};
        const int rc = ble_gattc_write_flat(conn_handle, _cccd_handle, enable_notify, sizeof(enable_notify),
                                            on_write_cccd, nullptr);
        if (rc != 0) {
            ESP_LOGW(kTag, "CCCD write failed: %d", rc);
        }
        return 0;
    }
    if (error->status != 0) {
        ESP_LOGW(kTag, "dsc discovery error: %u", error->status);
        return 0;
    }
    if (dsc != nullptr && ble_uuid_cmp(&dsc->uuid.u, &kCccdUuid.u) == 0) {
        _cccd_handle = dsc->handle;
        ESP_LOGI(kTag, "CCCD handle=%u", _cccd_handle);
    }
    return 0;
}

int on_write_cccd(uint16_t conn_handle, const struct ble_gatt_error* error, struct ble_gatt_attr* attr, void* arg)
{
    (void)conn_handle;
    (void)attr;
    (void)arg;
    if (error->status != 0) {
        ESP_LOGW(kTag, "CCCD write error: %u", error->status);
        return 0;
    }
    _subscribed.store(true);
    ESP_LOGI(kTag, "subscribed to IMU notifications");
    return 0;
}

void on_host_sync()
{
    int rc = ble_hs_util_ensure_addr(0);
    if (rc != 0) {
        ESP_LOGE(kTag, "ble_hs_util_ensure_addr failed: %d", rc);
        return;
    }
    rc = ble_hs_id_infer_auto(0, &_own_addr_type);
    if (rc != 0) {
        ESP_LOGE(kTag, "ble_hs_id_infer_auto failed: %d", rc);
        return;
    }
    _host_synced.store(true);
    ESP_LOGI(kTag, "host synced");
    start_scan();
}

void on_host_reset(int reason)
{
    ESP_LOGW(kTag, "host reset, reason=%d", reason);
    _host_synced.store(false);
}

void host_task(void* param)
{
    (void)param;
    nimble_port_run();
    nimble_port_freertos_deinit();
}

bool _host_ready = false;  // nimble_port_init done (by us or the peripheral)
bool _reuse_host = false;  // peripheral server owns the host/sync callback

void sync_poll_task(void*)
{
    // Reuse path only: the peripheral owns ble_hs_cfg.sync_cb, so poll for
    // the synced state instead of receiving our own sync callback.
    for (int i = 0; i < 100 && _running.load(); ++i) {
        if (ble_hs_synced()) {
            if (ble_hs_id_infer_auto(0, &_own_addr_type) == 0) {
                _host_synced.store(true);
                ESP_LOGI(kTag, "reused host synced, starting scan");
                start_scan();
            }
            break;
        }
        vTaskDelay(pdMS_TO_TICKS(50));
    }
    vTaskDelete(nullptr);
}

bool init_host_if_needed()
{
    static bool inited = false;
    if (inited) {
        return true;
    }
    // ble_hs_get_enabled_state() is NULL-safe before nimble_port_init();
    // ble_hs_synced() is not (it dereferences the host state context,
    // which is only allocated by nimble_port_init). ON == 2.
    if (ble_hs_get_enabled_state() == 2) {
        // Another part of the firmware (peripheral server) already owns the
        // host. Reuse it; only the address type is needed for scanning.
        _host_ready = true;
        _reuse_host = true;
        if (ble_hs_synced()) {
            if (ble_hs_id_infer_auto(0, &_own_addr_type) != 0) {
                return false;
            }
            _host_synced.store(true);
        }
        inited = true;
        return true;
    }

    const esp_err_t ret = nimble_port_init();
    if (ret != ESP_OK) {
        ESP_LOGE(kTag, "nimble_port_init failed: %d", ret);
        return false;
    }
    ble_hs_cfg.reset_cb        = on_host_reset;
    ble_hs_cfg.sync_cb         = on_host_sync;
    ble_hs_cfg.store_status_cb = ble_store_util_status_rr;
    ble_hs_cfg.sm_bonding      = 0;

    ble_store_config_init();
    nimble_port_freertos_init(host_task);
    _host_ready = true;
    inited = true;
    return true;
}

}  // namespace

bool start()
{
    if (_queue == nullptr) {
        _queue = xQueueCreate(128, sizeof(imu_remote::ImuSample));
        if (_queue == nullptr) {
            ESP_LOGE(kTag, "queue create failed");
            return false;
        }
    }
    _parser.reset();
    _seq_gaps.store(0);
    _queue_drops.store(0);
    _last_packet_us.store(0);
    _have_prev_seq = false;
    _running.store(true);

    if (!init_host_if_needed()) {
        _running.store(false);
        return false;
    }
    if (_host_synced.load()) {
        start_scan();
    } else if (_reuse_host) {
        xTaskCreate(sync_poll_task, "ble_imu_sync", 3072, nullptr, 5, nullptr);
    }
    return true;
}

void stop()
{
    _running.store(false);
    if (_host_ready && ble_gap_disc_active()) {
        ble_gap_disc_cancel();
    }
    _scanning.store(false);
    if (_host_ready && _conn_handle != BLE_HS_CONN_HANDLE_NONE) {
        ble_gap_terminate(_conn_handle, BLE_ERR_REM_USER_CONN_TERM);
    }
    _subscribed.store(false);
}

bool pop_sample(imu_remote::ImuSample& out)
{
    if (_queue == nullptr) {
        return false;
    }
    return xQueueReceive(_queue, &out, 0) == pdTRUE;
}

Stats stats()
{
    Stats result;
    result.scanning      = _scanning.load();
    result.connected     = _conn_handle != BLE_HS_CONN_HANDLE_NONE;
    result.subscribed    = _subscribed.load();
    result.packets_ok    = _parser.packets_ok();
    result.crc_errors    = _parser.crc_errors();
    result.seq_gaps      = _seq_gaps.load();
    result.queue_drops   = _queue_drops.load();
    result.conn_interval = _conn_interval.load();
    result.mtu           = _mtu.load();
    return result;
}

uint32_t last_packet_age_ms()
{
    const int64_t last = _last_packet_us.load();
    if (last == 0) {
        return UINT32_MAX;
    }
    const int64_t age_us = esp_timer_get_time() - last;
    return age_us <= 0 ? 0 : static_cast<uint32_t>(age_us / 1000);
}

}  // namespace ble_imu
