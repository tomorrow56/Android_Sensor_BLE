import { useState, useRef, useCallback, useEffect } from 'react';
import { SensorData, ConnectionState } from '@/lib/types';

// UUIDs from the Android app documentation
const SERVICE_UUID = '0000180a-0000-1000-8000-00805f9b34fb';
const CHARACTERISTIC_UUID = '00002a57-0000-1000-8000-00805f9b34fb';

function extractCompleteJsonObjects(stream: string) {
  const objects: string[] = [];
  let objectStart = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastCompleteEnd = 0;

  for (let index = 0; index < stream.length; index++) {
    const char = stream[index];

    if (objectStart === -1) {
      if (char === '{') {
        objectStart = index;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) {
        objects.push(stream.slice(objectStart, index + 1));
        objectStart = -1;
        lastCompleteEnd = index + 1;
      }
    }
  }

  if (objectStart !== -1) {
    return { objects, remainder: stream.slice(objectStart) };
  }

  const nextObjectStart = stream.indexOf('{', lastCompleteEnd);
  return {
    objects,
    remainder: nextObjectStart === -1 ? '' : stream.slice(nextObjectStart)
  };
}

export function useBleSensor() {
  const [data, setData] = useState<SensorData | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>({
    isConnected: false,
    isConnecting: false,
    error: null,
    deviceName: null,
  });

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const serverRef = useRef<BluetoothRemoteGATTServer | null>(null);
  const characteristicRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const decoderRef = useRef(new TextDecoder('utf-8'));
  const jsonBufferRef = useRef('');

  // Handle incoming data. Notifications can contain complete JSON objects or
  // arbitrary fragments, so reassemble the stream before parsing it.
  const handleCharacteristicValueChanged = useCallback((event: Event) => {
    const target = event.target as BluetoothRemoteGATTCharacteristic;
    if (!target.value) return;

    jsonBufferRef.current += decoderRef.current.decode(target.value, { stream: true });
    const { objects, remainder } = extractCompleteJsonObjects(jsonBufferRef.current);
    jsonBufferRef.current = remainder;

    for (const jsonString of objects) {
      try {
        const parsedData = JSON.parse(jsonString) as SensorData;

        // Add timestamp if missing or update it
        if (!parsedData.timestamp) {
          parsedData.timestamp = Date.now();
        }

        setData(parsedData);
      } catch (error) {
        console.error('Error parsing sensor data:', error);
      }
    }
  }, []);

  const disconnect = useCallback(() => {
    if (characteristicRef.current) {
      characteristicRef.current.removeEventListener(
        'characteristicvaluechanged',
        handleCharacteristicValueChanged
      );
      void characteristicRef.current.stopNotifications().catch(() => undefined);
    }
    if (deviceRef.current && deviceRef.current.gatt?.connected) {
      deviceRef.current.gatt.disconnect();
    }

    jsonBufferRef.current = '';
    decoderRef.current = new TextDecoder('utf-8');

    setConnectionState(prev => ({
      ...prev,
      isConnected: false,
      isConnecting: false,
      deviceName: null
    }));

    deviceRef.current = null;
    serverRef.current = null;
    characteristicRef.current = null;
  }, [handleCharacteristicValueChanged]);

  const connect = useCallback(async () => {
    jsonBufferRef.current = '';
    decoderRef.current = new TextDecoder('utf-8');
    setConnectionState(prev => ({ ...prev, isConnecting: true, error: null }));

    try {
      if (!navigator.bluetooth) {
        throw new Error('Web Bluetooth is not supported in this browser. Use desktop Chrome or Edge.');
      }

      // Request Bluetooth device
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
        optionalServices: [SERVICE_UUID]
      });

      deviceRef.current = device;

      device.addEventListener('gattserverdisconnected', () => {
        setConnectionState(prev => ({
          ...prev,
          isConnected: false,
          deviceName: null
        }));
      });

      // Connect to GATT Server
      if (!device.gatt) throw new Error('Device has no GATT server');
      const server = await device.gatt.connect();
      serverRef.current = server;

      // Get Service
      const service = await server.getPrimaryService(SERVICE_UUID);

      // Get Characteristic
      const characteristic = await service.getCharacteristic(CHARACTERISTIC_UUID);
      characteristicRef.current = characteristic;

      // Start Notifications
      await characteristic.startNotifications();
      characteristic.addEventListener('characteristicvaluechanged', handleCharacteristicValueChanged);

      setConnectionState({
        isConnected: true,
        isConnecting: false,
        error: null,
        deviceName: device.name || 'Unknown Device'
      });

    } catch (error) {
      console.error('Bluetooth connection error:', error);
      setConnectionState(prev => ({
        ...prev,
        isConnecting: false,
        error: error instanceof Error ? error.message : 'Connection failed'
      }));
    }
  }, [handleCharacteristicValueChanged]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (deviceRef.current && deviceRef.current.gatt?.connected) {
        deviceRef.current.gatt.disconnect();
      }
    };
  }, []);

  return {
    connect,
    disconnect,
    data,
    connectionState
  };
}
