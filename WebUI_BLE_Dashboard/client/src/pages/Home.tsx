import { useState, useEffect } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useBleSensor } from "@/hooks/useBleSensor";
import { SensorCard } from "@/components/SensorCard";
import { AxisSensorCard } from "@/components/AxisSensorCard";
import { MapCard } from "@/components/MapCard";
import {
  Activity,
  Compass,
  Sun,
  Magnet,
  Move,
  Zap,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  RefreshCw
} from "lucide-react";
import { cn } from "@/lib/utils";

export default function Home() {
  const { connect, disconnect, data, connectionState } = useBleSensor();
  const [elapsedTime, setElapsedTime] = useState(0);

  // Timer for session duration
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (connectionState.isConnected) {
      interval = setInterval(() => {
        setElapsedTime(prev => prev + 1);
      }, 1000);
    } else {
      setElapsedTime(0);
    }
    return () => clearInterval(interval);
  }, [connectionState.isConnected]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-background text-foreground p-4 md:p-8 font-sans selection:bg-primary/20">
      {/* Header Section */}
      <header className="max-w-7xl mx-auto mb-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight bg-gradient-to-r from-primary to-purple-400 bg-clip-text text-transparent">
            ENVIRONMENT METER
          </h1>
          <p className="text-muted-foreground mt-1 font-mono text-sm">
            REAL-TIME SENSOR TELEMETRY DASHBOARD
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className={cn(
            "px-3 py-1 rounded-full text-xs font-mono border flex items-center gap-2",
            connectionState.isConnected
              ? "bg-green-500/10 border-green-500/20 text-green-400"
              : "bg-red-500/10 border-red-500/20 text-red-400"
          )}>
            <div className={cn("w-2 h-2 rounded-full", connectionState.isConnected ? "bg-green-400 animate-pulse" : "bg-red-400")} />
            {connectionState.isConnected ? "ONLINE" : "OFFLINE"}
          </div>

          {connectionState.isConnected ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={disconnect}
              className="font-mono text-xs"
            >
              <BluetoothOff className="mr-2 h-4 w-4" />
              DISCONNECT
            </Button>
          ) : (
            <Button
              variant="default"
              size="sm"
              onClick={connect}
              disabled={connectionState.isConnecting}
              className="font-mono text-xs bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {connectionState.isConnecting ? (
                <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Bluetooth className="mr-2 h-4 w-4" />
              )}
              {connectionState.isConnecting ? "SCANNING..." : "CONNECT DEVICE"}
            </Button>
          )}
        </div>
      </header>

      {connectionState.error && (
        <div className="max-w-7xl mx-auto mb-6">
          <Alert variant="destructive" className="border-destructive/40">
            <AlertTitle>Connection Error</AlertTitle>
            <AlertDescription>{connectionState.error}</AlertDescription>
          </Alert>
        </div>
      )}

      {/* Main Dashboard Grid */}
      <main className="max-w-7xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 md:gap-6">

        {/* Status Card */}
        <div className="col-span-1 md:col-span-2 lg:col-span-1 row-span-1">
          <SensorCard
            title="Session Status"
            icon={connectionState.isConnected ? BluetoothConnected : Bluetooth}
            value={connectionState.isConnected ? "Active" : "Ready"}
            className="h-full bg-gradient-to-br from-card to-card/50"
            color={connectionState.isConnected ? "green" : "default"}
            footer={
              <div className="flex justify-between items-center mt-4 text-xs font-mono text-muted-foreground">
                <span>DEVICE: {connectionState.deviceName || "--"}</span>
                <span>TIME: {formatTime(elapsedTime)}</span>
              </div>
            }
          />
        </div>

        {/* Light Sensor */}
        <SensorCard
          title="Ambient Light"
          icon={Sun}
          value={data?.light?.lux?.toFixed(1) ?? "--"}
          unit="LUX"
          color="amber"
          className="col-span-1"
        />

        {/* Proximity */}
        <SensorCard
          title="Proximity"
          icon={Zap}
          value={data?.proximity?.distance?.toFixed(1) ?? "--"}
          unit="CM"
          color="purple"
          className="col-span-1"
        />

        {/* GPS Speed (if available) */}
        <SensorCard
          title="Movement Speed"
          icon={Activity}
          value={data?.gps?.speed?.toFixed(2) ?? "--"}
          unit="M/S"
          color="cyan"
          className="col-span-1"
        />

        {/* Accelerometer */}
        <AxisSensorCard
          title="Accelerometer"
          icon={Move}
          data={data?.accelerometer}
          unit="m/s²"
          color="red"
          className="col-span-1 md:col-span-2"
        />

        {/* Gyroscope */}
        <AxisSensorCard
          title="Gyroscope"
          icon={Compass}
          data={data?.gyroscope}
          unit="rad/s"
          color="green"
          className="col-span-1 md:col-span-2"
        />

        {/* Magnetometer */}
        <AxisSensorCard
          title="Magnetometer"
          icon={Magnet}
          data={data?.magnetometer}
          unit="μT"
          color="purple"
          className="col-span-1 md:col-span-2"
        />

        {/* Gravity */}
        <AxisSensorCard
          title="Gravity"
          icon={Activity}
          data={data?.gravity}
          unit="m/s²"
          color="default"
          className="col-span-1 md:col-span-2"
        />

        {/* GPS Location Map */}
        <div className="col-span-1 md:col-span-2 lg:col-span-4 h-[400px]">
          <MapCard
            latitude={data?.gps?.latitude}
            longitude={data?.gps?.longitude}
            altitude={data?.gps?.altitude}
            accuracy={data?.gps?.accuracy}
            className="h-full"
          />
        </div>

      </main>

      {/* Footer */}
      <footer className="max-w-7xl mx-auto mt-12 text-center text-xs text-muted-foreground font-mono opacity-50">
        <p>SENSOR DASHBOARD v1.0 • POWERED BY WEB BLUETOOTH API</p>
      </footer>
    </div>
  );
}
