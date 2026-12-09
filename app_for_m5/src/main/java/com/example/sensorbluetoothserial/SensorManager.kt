package com.example.sensorbluetoothserial

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager as AndroidSensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import androidx.core.content.ContextCompat

data class ImuSnapshot(
    val gyroTsMs: Long,
    val accel: AccelerometerData?,
    val gyro: GyroscopeData?,
    val gravity: GravityData?,
    val accelAgeMs: Int,
    val gravityAgeMs: Int
)

class SensorDataManager(private val context: Context) : SensorEventListener, LocationListener {
    
    private val sensorManager: AndroidSensorManager = 
        context.getSystemService(Context.SENSOR_SERVICE) as AndroidSensorManager
    private val locationManager: LocationManager = 
        context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    
    private var accelerometerSensor: Sensor? = null
    private var gyroscopeSensor: Sensor? = null
    private var lightSensor: Sensor? = null
    private var magnetometerSensor: Sensor? = null
    private var proximitySensor: Sensor? = null
    private var gravitySensor: Sensor? = null
    
    private var currentAccelerometer: AccelerometerData? = null
    private var currentGyroscope: GyroscopeData? = null
    private var currentLight: LightData? = null
    private var currentGps: GpsData? = null
    private var currentMagnetometer: MagnetometerData? = null
    private var currentProximity: ProximityData? = null
    private var currentGravity: GravityData? = null
    
    private var accelTsMs: Long? = null
    private var gyroTsMs: Long? = null
    private var gravityTsMs: Long? = null
    var onGyroSample: ((ImuSnapshot) -> Unit)? = null

    @Volatile var gyroEvents = 0L
        private set
    @Volatile var maxGyroTsJumpMs = 0L
        private set
    @Volatile var maxGyroWallGapMs = 0L
        private set
    private var lastGyroWallMs: Long? = null

    fun resetGyroDiagnostics() {
        gyroEvents = 0
        maxGyroTsJumpMs = 0
        maxGyroWallGapMs = 0
        lastGyroWallMs = null
    }

    var samplingRateUs: Int = AndroidSensorManager.SENSOR_DELAY_NORMAL
        set(value) {
            field = value
            if (isStarted) {
                stop()
                start()
            }
        }
    
    private var isStarted = false
    
    init {
        accelerometerSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        gyroscopeSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)
        lightSensor = sensorManager.getDefaultSensor(Sensor.TYPE_LIGHT)
        magnetometerSensor = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD)
        proximitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_PROXIMITY)
        gravitySensor = sensorManager.getDefaultSensor(Sensor.TYPE_GRAVITY)
    }
    
    private fun register(sensor: Sensor?) {
        sensor ?: return
        try {
            sensorManager.registerListener(this, sensor, samplingRateUs)
        } catch (e: SecurityException) {
            // 高サンプリング権限がない環境では200Hz周期に落として続行する
            sensorManager.registerListener(this, sensor, 5000)
        }
    }

    fun start() {
        if (isStarted) return

        register(accelerometerSensor)
        register(gyroscopeSensor)
        register(lightSensor)
        register(magnetometerSensor)
        register(proximitySensor)
        register(gravitySensor)
        
        try {
            if (ContextCompat.checkSelfPermission(
                    context,
                    android.Manifest.permission.ACCESS_FINE_LOCATION
                ) == android.content.pm.PackageManager.PERMISSION_GRANTED
            ) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    1000L, // 1秒ごと
                    0f,
                    this
                )
            }
        } catch (e: Exception) {
            e.printStackTrace()
        }
        
        isStarted = true
    }
    
    fun stop() {
        if (!isStarted) return

        try {
            sensorManager.unregisterListener(this)
            locationManager.removeUpdates(this)
        } finally {
            accelTsMs = null
            gyroTsMs = null
            gravityTsMs = null
            isStarted = false
        }
    }

    fun getImuSnapshot(): ImuSnapshot? {
        val gyroTime = gyroTsMs ?: return null
        val accelTime = accelTsMs
        val gravityTime = gravityTsMs
        return ImuSnapshot(
            gyroTsMs = gyroTime,
            accel = if (accelTime != null) currentAccelerometer else null,
            gyro = currentGyroscope,
            gravity = if (gravityTime != null) currentGravity else null,
            accelAgeMs = accelTime?.let { (gyroTime - it).coerceIn(0L, 255L).toInt() } ?: 255,
            gravityAgeMs = gravityTime?.let { (gyroTime - it).coerceIn(0L, 255L).toInt() } ?: 255
        )
    }
    
    fun getCurrentData(): SensorData {
        return SensorData(
            timestamp = System.currentTimeMillis(),
            accelerometer = currentAccelerometer,
            gyroscope = currentGyroscope,
            light = currentLight,
            gps = currentGps,
            magnetometer = currentMagnetometer,
            proximity = currentProximity,
            gravity = currentGravity
        )
    }
    
    override fun onSensorChanged(event: SensorEvent?) {
        event?.let {
            when (it.sensor.type) {
                Sensor.TYPE_ACCELEROMETER -> {
                    currentAccelerometer = AccelerometerData(
                        x = it.values[0],
                        y = it.values[1],
                        z = it.values[2]
                    )
                    accelTsMs = it.timestamp / 1_000_000L
                }
                Sensor.TYPE_GYROSCOPE -> {
                    currentGyroscope = GyroscopeData(
                        x = it.values[0],
                        y = it.values[1],
                        z = it.values[2]
                    )
                    val tsMs = it.timestamp / 1_000_000L
                    // 診断: センサーハブのバッチ配送/時刻ジャンプを検出する
                    gyroEvents++
                    val prevTs = gyroTsMs
                    if (prevTs != null) {
                        val jump = tsMs - prevTs
                        if (jump > maxGyroTsJumpMs) maxGyroTsJumpMs = jump
                    }
                    val wallNow = android.os.SystemClock.elapsedRealtime()
                    val prevWall = lastGyroWallMs
                    if (prevWall != null) {
                        val gap = wallNow - prevWall
                        if (gap > maxGyroWallGapMs) maxGyroWallGapMs = gap
                    }
                    lastGyroWallMs = wallNow
                    gyroTsMs = tsMs
                    onGyroSample?.let { callback -> getImuSnapshot()?.let(callback) }
                }
                Sensor.TYPE_LIGHT -> {
                    currentLight = LightData(lux = it.values[0])
                }
                Sensor.TYPE_MAGNETIC_FIELD -> {
                    currentMagnetometer = MagnetometerData(
                        x = it.values[0],
                        y = it.values[1],
                        z = it.values[2]
                    )
                }
                Sensor.TYPE_PROXIMITY -> {
                    currentProximity = ProximityData(distance = it.values[0])
                }
                Sensor.TYPE_GRAVITY -> {
                    currentGravity = GravityData(
                        x = it.values[0],
                        y = it.values[1],
                        z = it.values[2]
                    )
                    gravityTsMs = it.timestamp / 1_000_000L
                }
                else -> Unit
            }
        }
    }
    
    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // 精度変更時の処理（必要に応じて実装）
    }
    
    override fun onLocationChanged(location: Location) {
        currentGps = GpsData(
            latitude = location.latitude,
            longitude = location.longitude,
            altitude = location.altitude,
            accuracy = location.accuracy,
            speed = location.speed
        )
    }
    
    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {
        // 非推奨メソッド
    }
    
    override fun onProviderEnabled(provider: String) {
        // プロバイダ有効化時の処理
    }
    
    override fun onProviderDisabled(provider: String) {
        // プロバイダ無効化時の処理
    }
}
