package com.example.sensorbluetoothserial

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.round

object BinaryImuPacket {
    // Reference vector (seq=1, ts=123456, flags=7, ages=2/3):
    // a501010040e201000000cf09000033009aff00000000cf09000007000203e2de
    fun encode(
        seq: Int,
        sensorTsMs: Long,
        accel: AccelerometerData?,
        gyro: GyroscopeData?,
        gravity: GravityData?,
        flags: Int,
        accelAgeMs: Int,
        gravityAgeMs: Int
    ): ByteArray {
        val packet = ByteBuffer.allocate(32).order(ByteOrder.LITTLE_ENDIAN)
        packet.put(0xA5.toByte())
        packet.put(0x01.toByte())
        packet.putShort(seq.toShort())
        packet.putInt(sensorTsMs.toInt())
        packet.putVector(accel?.x ?: 0f, accel?.y ?: 0f, accel?.z ?: 0f, 256)
        packet.putVector(gyro?.x ?: 0f, gyro?.y ?: 0f, gyro?.z ?: 0f, 512)
        packet.putVector(gravity?.x ?: 0f, gravity?.y ?: 0f, gravity?.z ?: 0f, 256)
        packet.put(flags.toByte())
        packet.put(0.toByte())
        packet.put(accelAgeMs.coerceIn(0, 255).toByte())
        packet.put(gravityAgeMs.coerceIn(0, 255).toByte())
        packet.putShort(crc16(packet.array(), packet.position()).toShort())
        return packet.array()
    }

    private fun ByteBuffer.putVector(x: Float, y: Float, z: Float, scale: Int) {
        putShort(quantize(x, scale))
        putShort(quantize(y, scale))
        putShort(quantize(z, scale))
    }

    private fun quantize(value: Float, scale: Int): Short =
        round(value.toDouble() * scale).toInt().coerceIn(-32768, 32767).toShort()

    private fun crc16(bytes: ByteArray, length: Int): Int {
        var crc = 0xFFFF
        for (index in 0 until length) {
            crc = crc xor ((bytes[index].toInt() and 0xFF) shl 8)
            repeat(8) {
                crc = if ((crc and 0x8000) != 0) (crc shl 1) xor 0x1021 else crc shl 1
                crc = crc and 0xFFFF
            }
        }
        return crc
    }
}
