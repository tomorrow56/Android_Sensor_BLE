export interface AccelerometerData {
  x: number;
  y: number;
  z: number;
}

export interface GyroscopeData {
  x: number;
  y: number;
  z: number;
}

export interface LightData {
  lux: number;
}

export interface GpsData {
  latitude: number;
  longitude: number;
  altitude: number;
  accuracy: number;
  speed: number;
}

export interface MagnetometerData {
  x: number;
  y: number;
  z: number;
}

export interface ProximityData {
  distance: number;
}

export interface GravityData {
  x: number;
  y: number;
  z: number;
}

export interface SensorData {
  timestamp: number;
  accelerometer?: AccelerometerData;
  gyroscope?: GyroscopeData;
  light?: LightData;
  gps?: GpsData;
  magnetometer?: MagnetometerData;
  proximity?: ProximityData;
  gravity?: GravityData;
}

export interface ConnectionState {
  isConnected: boolean;
  isConnecting: boolean;
  error: string | null;
  deviceName: string | null;
}
