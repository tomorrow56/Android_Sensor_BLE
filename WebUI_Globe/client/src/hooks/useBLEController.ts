/* Web Bluetooth API hook for connecting to Android_Sensor_BLE app
 * Service UUID: 0000180A-0000-1000-8000-00805F9B34FB
 * Characteristic UUID: 00002A57-0000-1000-8000-00805F9B34FB
 */

import { useState, useCallback, useRef } from "react";

export interface SensorData {
  timestamp: number;
  accelerometer?: { x: number; y: number; z: number };
  gyroscope?: { x: number; y: number; z: number };
  magnetometer?: { x: number; y: number; z: number };
  gravity?: { x: number; y: number; z: number };
  gps?: {
    latitude: number;
    longitude: number;
    altitude: number;
    accuracy: number;
    speed: number;
  };
  light?: { lux: number };
  proximity?: { distance: number };
}

export type ConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

const SERVICE_UUID = "0000180a-0000-1000-8000-00805f9b34fb";
const CHARACTERISTIC_UUID = "00002a57-0000-1000-8000-00805f9b34fb";

export function useBLEController() {
  const [status, setStatus] = useState<ConnectionStatus>("disconnected");
  const [sensorData, setSensorData] = useState<SensorData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const characteristicRef = useRef<BluetoothRemoteGATTCharacteristic | null>(
    null
  );

  const connect = useCallback(async () => {
    // Check if Web Bluetooth API is supported
    if (!navigator.bluetooth) {
      setError(
        "このブラウザはWeb Bluetooth APIをサポートしていません。Chrome、Edge、またはOperaをご使用ください。"
      );
      setStatus("error");
      return;
    }

    try {
      setStatus("connecting");
      setError(null);

      // Request Bluetooth device
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
        optionalServices: [SERVICE_UUID],
      });

      deviceRef.current = device;

      // Add disconnect handler
      device.addEventListener("gattserverdisconnected", () => {
        setStatus("disconnected");
        setSensorData(null);
        console.log("BLE device disconnected");
      });

      // Connect to GATT server
      const server = await device.gatt?.connect();
      if (!server) {
        throw new Error("GATT server connection failed");
      }

      // Get service
      const service = await server.getPrimaryService(SERVICE_UUID);

      // Get characteristic
      const characteristic =
        await service.getCharacteristic(CHARACTERISTIC_UUID);
      characteristicRef.current = characteristic;

      // Start notifications
      await characteristic.startNotifications();

      // Handle incoming data
      characteristic.addEventListener(
        "characteristicvaluechanged",
        (event: Event) => {
          const target = event.target as BluetoothRemoteGATTCharacteristic;
          const value = target.value;

          if (!value) return;

          try {
            // Decode UTF-8 text
            const decoder = new TextDecoder("utf-8");
            const jsonString = decoder.decode(value);

            // Parse JSON
            const data = JSON.parse(jsonString) as SensorData;
            setSensorData(data);
          } catch (err) {
            console.error("Error parsing sensor data:", err);
          }
        }
      );

      setStatus("connected");
      console.log("BLE device connected successfully");
    } catch (err) {
      console.error("BLE connection error:", err);
      setError(err instanceof Error ? err.message : "接続に失敗しました");
      setStatus("error");

      // Reset after error
      setTimeout(() => {
        setStatus("disconnected");
        setError(null);
      }, 3000);
    }
  }, []);

  const disconnect = useCallback(async () => {
    try {
      if (characteristicRef.current) {
        await characteristicRef.current.stopNotifications();
        characteristicRef.current = null;
      }

      if (deviceRef.current?.gatt?.connected) {
        deviceRef.current.gatt.disconnect();
      }

      deviceRef.current = null;
      setStatus("disconnected");
      setSensorData(null);
      setError(null);
    } catch (err) {
      console.error("Disconnect error:", err);
    }
  }, []);

  return {
    status,
    sensorData,
    error,
    connect,
    disconnect,
    isConnected: status === "connected",
  };
}
