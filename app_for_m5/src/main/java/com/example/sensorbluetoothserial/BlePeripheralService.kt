package com.example.sensorbluetoothserial

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.os.ParcelUuid
import java.util.UUID
import android.content.Intent
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import com.google.gson.Gson
import java.util.Timer
import java.util.TimerTask

enum class TxMode { JSON, BINARY }

class BlePeripheralService : Service() {
    
    // BLE UUIDs
    private val SERVICE_UUID = UUID.fromString("0000180A-0000-1000-8000-00805F9B34FB") // Device Information Service (例として)
    private val CHARACTERISTIC_UUID = UUID.fromString("00002A57-0000-1000-8000-00805F9B34FB") // Sensor Location Characteristic (例として)
    private val CCC_DESCRIPTOR_UUID = UUID.fromString("00002902-0000-1000-8000-00805F9B34FB") // Client Characteristic Configuration Descriptor

    private lateinit var bluetoothManager: BluetoothManager
    private lateinit var bluetoothAdapter: BluetoothAdapter
    private var gattServer: BluetoothGattServer? = null
    private var sensorCharacteristic: BluetoothGattCharacteristic? = null
    private val devicesLock = Any()
    private val connectedDevices = mutableMapOf<BluetoothDevice, Int>()
    private val subscribedDevices = mutableSetOf<BluetoothDevice>()
    private val notifyFailures = mutableMapOf<BluetoothDevice, Int>()
    private val DEFAULT_MTU = 23  // BLE 4.0のデフォルトMTU
    private val ATT_HEADER_SIZE = 3  // ATTヘッダーサイズ

    private val advertiseCallback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
            Log.i(TAG, "BLE Advertising started successfully")
        }

        override fun onStartFailure(errorCode: Int) {
            Log.e(TAG, "BLE Advertising failed: $errorCode")
        }
    }

    private val gattServerCallback = object : BluetoothGattServerCallback() {
        override fun onConnectionStateChange(device: android.bluetooth.BluetoothDevice?, status: Int, newState: Int) {
            super.onConnectionStateChange(device, status, newState)
            if (newState == android.bluetooth.BluetoothProfile.STATE_CONNECTED) {
                Log.i(TAG, "Device connected: ${device?.address}")
                device?.let { 
                    synchronized(devicesLock) { connectedDevices[it] = DEFAULT_MTU }
                }
            } else if (newState == android.bluetooth.BluetoothProfile.STATE_DISCONNECTED) {
                Log.i(TAG, "Device disconnected: ${device?.address}")
                device?.let {
                    synchronized(devicesLock) {
                        connectedDevices.remove(it)
                        subscribedDevices.remove(it)
                        notifyFailures.remove(it)
                    }
                }
            }
        }
        
        override fun onMtuChanged(device: android.bluetooth.BluetoothDevice?, mtu: Int) {
            super.onMtuChanged(device, mtu)
            device?.let {
                synchronized(devicesLock) { connectedDevices.replace(it, mtu) }
                Log.i(TAG, "MTU changed for ${it.address}: $mtu")
            }
        }

        override fun onCharacteristicReadRequest(device: android.bluetooth.BluetoothDevice?, requestId: Int, offset: Int, characteristic: BluetoothGattCharacteristic?) {
            super.onCharacteristicReadRequest(device, requestId, offset, characteristic)
            if (characteristic?.uuid == CHARACTERISTIC_UUID) {
                // 読み取りリクエストには現在のデータを返す
                val data = getCurrentSensorData()
                val jsonData = gson.toJson(data)
                gattServer?.sendResponse(device, requestId, android.bluetooth.BluetoothGatt.GATT_SUCCESS, offset, jsonData.toByteArray())
            } else {
                gattServer?.sendResponse(device, requestId, android.bluetooth.BluetoothGatt.GATT_READ_NOT_PERMITTED, offset, null)
            }
        }

        override fun onDescriptorWriteRequest(device: android.bluetooth.BluetoothDevice?, requestId: Int, descriptor: BluetoothGattDescriptor?, preparedWrite: Boolean, responseNeeded: Boolean, offset: Int, value: ByteArray?) {
            super.onDescriptorWriteRequest(device, requestId, descriptor, preparedWrite, responseNeeded, offset, value)
            if (descriptor?.uuid == CCC_DESCRIPTOR_UUID) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, android.bluetooth.BluetoothGatt.GATT_SUCCESS, offset, null)
                }
                val isEnabled = value?.contentEquals(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE) ?: false
                Log.i(TAG, "Notification for ${device?.address} is now ${if (isEnabled) "enabled" else "disabled"}")
                device?.let {
                    synchronized(devicesLock) {
                        if (isEnabled) subscribedDevices.add(it) else subscribedDevices.remove(it)
                    }
                }
            } else {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, android.bluetooth.BluetoothGatt.GATT_FAILURE, offset, null)
                }
            }
        }
    }
    
    private val binder = LocalBinder()
    private var sensorDataManager: SensorDataManager? = null
    private var timer: Timer? = null
    private val gson = Gson()
    private var isRunning = false
    private var txMode = TxMode.JSON
    private var lastSentTsMs: Long? = null
    private var lastSentWallMs: Long? = null
    private var binarySeq = 0
    private var binarySent = 0L
    private var binaryDropped = 0L
    private var jsonSent = 0L
    private var burstSuppressed = 0L
    private var previousNotifyFailed = false
    
    inner class LocalBinder : Binder() {
        fun getService(): BlePeripheralService = this@BlePeripheralService
    }
    
    override fun onCreate() {
        super.onCreate()
        Log.d(TAG, "Service onCreate")
        bluetoothManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        bluetoothAdapter = bluetoothManager.adapter
        sensorDataManager = SensorDataManager(this)
        createNotificationChannel()
        // BLE権限が未許可の時点でbindされても落ちないよう、権限確認後に初期化する
        ensureBleReady()
    }

    private fun hasPermission(permission: String): Boolean =
        androidx.core.content.ContextCompat.checkSelfPermission(
            this, permission
        ) == android.content.pm.PackageManager.PERMISSION_GRANTED

    private fun ensureBleReady() {
        if (gattServer != null) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            !hasPermission(android.Manifest.permission.BLUETOOTH_CONNECT)
        ) {
            Log.w(TAG, "BLUETOOTH_CONNECT not granted yet; deferring GATT setup")
            return
        }
        try {
            setupGattServer()
        } catch (e: SecurityException) {
            Log.e(TAG, "GATT setup failed (permission)", e)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            !hasPermission(android.Manifest.permission.BLUETOOTH_ADVERTISE)
        ) {
            Log.w(TAG, "BLUETOOTH_ADVERTISE not granted yet; deferring advertising")
            return
        }
        try {
            startAdvertising()
        } catch (e: SecurityException) {
            Log.e(TAG, "Advertising failed (permission)", e)
        }
    }
    
    override fun onBind(intent: Intent?): IBinder {
        Log.d(TAG, "Service onBind")
        return binder
    }
    
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Log.d(TAG, "Service onStartCommand")
        try {
            startForeground(NOTIFICATION_ID, createNotification())
        } catch (e: Exception) {
            Log.e(TAG, "Error starting foreground service", e)
        }
        return START_STICKY
    }
    
    fun startDataCollection(samplingIntervalMs: Long, txMode: TxMode = TxMode.JSON) {
        if (isRunning) {
            Log.d(TAG, "Data collection already running")
            return
        }
        
        Log.d(TAG, "Starting data collection with interval: $samplingIntervalMs ms")
        this.txMode = txMode
        ensureBleReady()
        
        // センサーのサンプリングレートを設定
        val sensorDelay = when {
            // SENSOR_DELAY_FASTEST(0us)はAndroid 12以降HIGH_SAMPLING_RATE_SENSORS必須のため明示周期を使う
            txMode == TxMode.BINARY || samplingIntervalMs <= 20 -> 2500
            samplingIntervalMs <= 50 -> android.hardware.SensorManager.SENSOR_DELAY_GAME
            samplingIntervalMs <= 200 -> android.hardware.SensorManager.SENSOR_DELAY_UI
            else -> android.hardware.SensorManager.SENSOR_DELAY_NORMAL
        }
        sensorDataManager?.samplingRateUs = sensorDelay
        
        try {
            sensorDataManager?.start()
            
            if (txMode == TxMode.BINARY) {
                // ジャイロイベント駆動ではなく実時間タイマーで送る。
                // センサーハブのバッチ配送や時刻ジャンプに送信ペースを乱されないため。
                sensorDataManager?.resetGyroDiagnostics()
                timer = Timer()
                timer?.scheduleAtFixedRate(object : TimerTask() {
                    override fun run() {
                        sensorDataManager?.getImuSnapshot()?.let { sendBinaryData(it, samplingIntervalMs) }
                    }
                }, 0, samplingIntervalMs)
            } else {
                // タイマーでデータを定期的に送信
                timer = Timer()
                timer?.scheduleAtFixedRate(object : TimerTask() {
                    override fun run() {
                        sendSensorData()
                    }
                }, 0, samplingIntervalMs)
            }

            isRunning = true
            lastStartError = null
            Log.d(TAG, "Data collection started successfully")
        } catch (e: Throwable) {
            lastStartError = "${e.javaClass.simpleName}: ${e.message}"
            Log.e(TAG, "Error starting data collection", e)
        }
    }

    @Volatile
    var lastStartError: String? = null
        private set
    
    fun stopDataCollection() {
        if (!isRunning) {
            Log.d(TAG, "Data collection not running")
            return
        }
        
        Log.d(TAG, "Stopping data collection")
        sensorDataManager?.onGyroSample = null
        lastSentTsMs = null
        lastSentWallMs = null
        binarySeq = 0
        binarySent = 0
        binaryDropped = 0
        jsonSent = 0
        burstSuppressed = 0
        previousNotifyFailed = false
        
        try {
            timer?.cancel()
            timer = null

            sensorDataManager?.stop()

            Log.d(TAG, "Data collection stopped successfully")
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping data collection", e)
        } finally {
            // 例外があっても再開始できる状態に戻す
            isRunning = false
        }
    }

    fun stopForegroundService() {
        stopForeground(STOP_FOREGROUND_REMOVE)
    }
    
    fun isCollecting(): Boolean = isRunning
    
    fun getCurrentSensorData(): SensorData? {
        return sensorDataManager?.getCurrentData()
    }
    
    fun getBinaryStats(): String? =
        if (isRunning && txMode == TxMode.BINARY) "Sent: $binarySent / Dropped: $binaryDropped" else null

    fun getTxStats(): String? {
        if (!isRunning) return null
        val devices = synchronized(devicesLock) { subscribedDevices.size }
        return if (txMode == TxMode.BINARY) {
            val diag = sensorDataManager?.let {
                "GyroEvents: ${it.gyroEvents} / MaxTsJump: ${it.maxGyroTsJumpMs}ms / MaxWallGap: ${it.maxGyroWallGapMs}ms"
            } ?: ""
            "Sent: $binarySent / Dropped: $binaryDropped / Devices: $devices\nStaleRepeats: $burstSuppressed\n$diag"
        } else {
            "Sent(JSON): $jsonSent / Devices: $devices"
        }
    }

    private fun sendBinaryData(snapshot: ImuSnapshot, intervalMs: Long) {
        // タイマー駆動なので間引きは不要。前回と同じジャイロ時刻なら
        // 新しいサンプルが来ていない(ハブのバッチ待ち)として数える。
        if (snapshot.gyroTsMs == lastSentTsMs) burstSuppressed++
        val wallNow = android.os.SystemClock.elapsedRealtime()
        val server = gattServer ?: return
        val characteristic = sensorCharacteristic ?: return
        val devices = synchronized(devicesLock) {
            connectedDevices.filterKeys { it in subscribedDevices }
        }
        if (devices.isEmpty()) return

        var flags = 0
        if (snapshot.accel != null) flags = flags or 0x01
        if (snapshot.gyro != null) flags = flags or 0x02
        if (snapshot.gravity != null) flags = flags or 0x04
        if (previousNotifyFailed) flags = flags or 0x08
        val packet = BinaryImuPacket.encode(
            binarySeq, snapshot.gyroTsMs, snapshot.accel, snapshot.gyro, snapshot.gravity,
            flags, snapshot.accelAgeMs, snapshot.gravityAgeMs
        )
        lastSentTsMs = snapshot.gyroTsMs
        lastSentWallMs = wallNow
        binarySeq = (binarySeq + 1) and 0xFFFF
        previousNotifyFailed = false

        for ((device, mtu) in devices) {
            val chunkSize = (mtu - ATT_HEADER_SIZE).coerceAtLeast(20)
            var offset = 0
            while (offset < packet.size) {
                val end = minOf(offset + chunkSize, packet.size)
                val chunk = if (offset == 0 && end == packet.size) packet else packet.copyOfRange(offset, end)
                val accepted = try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        val status = server.notifyCharacteristicChanged(device, characteristic, false, chunk)
                        if (status != BluetoothStatusCodes.SUCCESS) {
                            Log.w(TAG, "Binary notification returned status $status")
                        }
                        status == BluetoothStatusCodes.SUCCESS
                    } else {
                        characteristic.value = chunk
                        server.notifyCharacteristicChanged(device, characteristic, false)
                    }
                } catch (e: SecurityException) {
                    Log.w(TAG, "Binary notification permission denied", e)
                    false
                }
                if (!accepted) {
                    previousNotifyFailed = true
                    binaryDropped++
                    Log.w(TAG, "Binary notification failed for ${device.address} at offset $offset")
                    // 応答のないデバイス(幽霊接続)は繰り返し失敗したら外す
                    synchronized(devicesLock) {
                        val failures = (notifyFailures[device] ?: 0) + 1
                        notifyFailures[device] = failures
                        if (failures >= 20) {
                            connectedDevices.remove(device)
                            subscribedDevices.remove(device)
                            notifyFailures.remove(device)
                            Log.w(TAG, "Removed unresponsive device ${device.address}")
                        }
                    }
                    break
                } else {
                    synchronized(devicesLock) { notifyFailures.remove(device) }
                }
                offset = end
            }
            if (offset == packet.size) binarySent++
        }
    }

    private fun sendSensorData() {
        try {
            val data = sensorDataManager?.getCurrentData() ?: return
            val jsonData = gson.toJson(data)
            val jsonBytes = jsonData.toByteArray(Charsets.UTF_8)
            
            // BLEで送信（常に分割して送信 - BLE通知の信頼性のため）
            sensorCharacteristic?.let { characteristic ->
                val devices = synchronized(devicesLock) { connectedDevices.keys.toList() }
                if (devices.isNotEmpty()) jsonSent++
                devices.forEach { device ->
                    // 常に小さいチャンクで送信（MTUに関係なく244バイト以下）
                    val maxPayload = 244  // 安全なペイロードサイズ
                    
                    Log.d(TAG, "Device ${device.address}: dataSize=${jsonBytes.size}, maxPayload=$maxPayload")
                    
                    // 常に分割して送信
                    var offset = 0
                    var chunkNum = 0
                    while (offset < jsonBytes.size) {
                        val end = minOf(offset + maxPayload, jsonBytes.size)
                        val chunk = jsonBytes.copyOfRange(offset, end)
                        
                        characteristic.value = chunk
                        gattServer?.notifyCharacteristicChanged(device, characteristic, false)
                        Log.d(TAG, "Sent chunk $chunkNum: ${chunk.size} bytes (offset=$offset, isLast=${end >= jsonBytes.size})")
                        
                        offset = end
                        chunkNum++
                        
                        // チャンク間に少し待機（BLEスタックのバッファオーバーフロー防止）
                        if (offset < jsonBytes.size) {
                            Thread.sleep(30)
                        }
                    }
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error sending sensor data", e)
        }
    }
    
    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Sensor Data Service",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "センサーデータ収集サービス"
                }
                
                val notificationManager = getSystemService(NotificationManager::class.java)
                notificationManager?.createNotificationChannel(channel)
                Log.d(TAG, "Notification channel created")
            } catch (e: Exception) {
                Log.e(TAG, "Error creating notification channel", e)
            }
        }
    }
    
    private fun createNotification(): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("センサーデータ収集中")
            .setContentText("センサーデータを収集しています")
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }
    
    private fun setupGattServer() {
        gattServer = bluetoothManager.openGattServer(this, gattServerCallback)
        val service = BluetoothGattService(SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)
        
        sensorCharacteristic = BluetoothGattCharacteristic(
            CHARACTERISTIC_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ
        )
        
        // Notificationを有効にするためのDescriptor
        val cccDescriptor = BluetoothGattDescriptor(
            CCC_DESCRIPTOR_UUID,
            BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
        )
        sensorCharacteristic?.addDescriptor(cccDescriptor)
        
        service.addCharacteristic(sensorCharacteristic)
        gattServer?.addService(service)
        Log.i(TAG, "GATT Server setup complete")
    }

    private fun startAdvertising() {
        val advertiser = bluetoothAdapter.bluetoothLeAdvertiser ?: run {
            Log.e(TAG, "Failed to get BLE advertiser")
            return
        }

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
            .setConnectable(true)
            .setTimeout(0)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
            .build()

        val data = AdvertiseData.Builder()
            .setIncludeDeviceName(true)
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .build()

        advertiser.startAdvertising(settings, data, advertiseCallback)
        Log.i(TAG, "Advertising started")
    }

    private fun stopAdvertising() {
        try {
            bluetoothAdapter.bluetoothLeAdvertiser?.stopAdvertising(advertiseCallback)
        } catch (e: SecurityException) {
            Log.w(TAG, "stopAdvertising permission denied", e)
        }
        Log.i(TAG, "Advertising stopped")
    }

    override fun onDestroy() {
        Log.d(TAG, "Service onDestroy")
        stopAdvertising()
        gattServer?.close()
        gattServer = null
        stopDataCollection()
        super.onDestroy()
    }
    
    companion object {
        private const val TAG = "BlePeripheralService"
        private const val CHANNEL_ID = "SensorDataServiceChannel"
        private const val NOTIFICATION_ID = 1
    }
}
