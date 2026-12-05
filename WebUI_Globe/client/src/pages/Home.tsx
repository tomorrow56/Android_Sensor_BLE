/* Cosmic Exploration Design: Main page with 3D globe and holographic UI
 * - Fullscreen immersive experience
 * - Corner-positioned controls
 * - Central crosshair for targeting
 * - Translucent holographic panels
 */

import { useState, useEffect, useRef } from "react";
import Globe3D from "@/components/Globe3D";
import { Button } from "@/components/ui/button";
import { Bluetooth, Info, Navigation } from "lucide-react";
import { useBLEController } from "@/hooks/useBLEController";
import { useCountryInfo } from "@/hooks/useCountryInfo";
import CountryInfoPanel from "@/components/CountryInfoPanel";
import LoadingIndicator from "@/components/LoadingIndicator";
import DwellIndicator from "@/components/DwellIndicator";

export default function Home() {
  const { status, sensorData, error, connect, disconnect, isConnected } =
    useBLEController();
  const [showError, setShowError] = useState(false);
  const [globeRotation, setGlobeRotation] = useState<
    { x: number; y: number; z: number } | undefined
  >(undefined);
  const {
    countryInfo,
    weatherInfo,
    loading: countryLoading,
    weatherLoading,
    error: countryError,
    notice: countryNotice,
    fetchCountryByCoordinates,
    clearInfo,
  } = useCountryInfo();
  const [targetCoordinates, setTargetCoordinates] = useState<{
    lat: number;
    lon: number;
  } | null>(null);
  const [dwellTime, setDwellTime] = useState(0);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lon: number;
  } | null>(null);
  const lastStableCoordinatesRef = useRef<{ lat: number; lon: number } | null>(
    null
  );
  const lastLookupCoordinatesRef = useRef<{ lat: number; lon: number } | null>(
    null
  );
  const coordinateHistoryRef = useRef<
    Array<{ lat: number; lon: number; time: number }>
  >([]);
  const [isAutoRotating, setIsAutoRotating] = useState(false);
  const targetRotationRef = useRef<{ x: number; y: number; z: number } | null>(
    null
  );
  const hasCenteredGpsRef = useRef(false);
  const lastCoordinateDisplayRef = useRef(0);
  const latestSensorDataRef = useRef(sensorData);
  const tiltBaselineRef = useRef<{
    x: number;
    z: number;
    rotationX: number;
    rotationZ: number;
  } | null>(null);

  useEffect(() => {
    latestSensorDataRef.current = sensorData;
  }, [sensorData]);

  useEffect(() => {
    if (error) {
      setShowError(true);
      const timer = setTimeout(() => setShowError(false), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  // Update globe rotation based on sensor data
  useEffect(() => {
    // Don't update rotation if auto-rotating to GPS location
    if (isAutoRotating && isConnected) return;

    if (!isConnected || !sensorData) {
      tiltBaselineRef.current = null;
      targetRotationRef.current = null;
      setIsAutoRotating(false);
      setGlobeRotation(undefined);
      return;
    }

    // Use gyroscope and accelerometer data to control rotation
    // Gyroscope provides rotation rate, accelerometer provides tilt
    const gyro = sensorData.gyroscope;
    const accel = sensorData.accelerometer;
    const gravity = sensorData.gravity;

    if (gyro || accel || gravity) {
      setGlobeRotation(prev => {
        const current = prev || { x: 0, y: 0, z: 0 };

        // Apply gyroscope rotation (angular velocity)
        if (gyro) {
          tiltBaselineRef.current = null;
          return {
            x: current.x + gyro.x * 0.05,
            y: current.y + gyro.y * 0.05,
            z: current.z + gyro.z * 0.05,
          };
        }

        // Fallback to gravity/accelerometer for tilt-based rotation
        if (gravity || accel) {
          const data = gravity || accel!;
          const x = Math.atan2(data.y, data.z);
          const z = Math.atan2(data.x, data.z);
          const baseline = tiltBaselineRef.current ?? {
            x,
            z,
            rotationX: current.x,
            rotationZ: current.z,
          };
          tiltBaselineRef.current = baseline;
          return {
            x:
              baseline.rotationX +
              Math.atan2(Math.sin(x - baseline.x), Math.cos(x - baseline.x)),
            y: current.y,
            z:
              baseline.rotationZ +
              Math.atan2(Math.sin(z - baseline.z), Math.cos(z - baseline.z)),
          };
        }

        return current;
      });
    }
  }, [sensorData, isConnected]);

  // Handle crosshair intersection from Raycaster
  const handleCrosshairIntersect = (lat: number, lon: number) => {
    const now = Date.now();
    if (now - lastCoordinateDisplayRef.current < 100) return;
    lastCoordinateDisplayRef.current = now;
    if (isAutoRotating) {
      setTargetCoordinates({ lat, lon });
      return;
    }

    const previousLookup = lastLookupCoordinatesRef.current;
    const longitudeDistance = (a: number, b: number) =>
      Math.abs(((a - b + 540) % 360) - 180);
    if (
      previousLookup &&
      (Math.abs(lat - previousLookup.lat) > 0.25 ||
        longitudeDistance(lon, previousLookup.lon) > 0.25)
    ) {
      lastLookupCoordinatesRef.current = null;
      hasFetchedRef.current = false;
      setDwellTime(0);
      clearInfo();
    }

    // Add to history
    coordinateHistoryRef.current.push({ lat, lon, time: now });

    // Keep only last 1 second of history
    coordinateHistoryRef.current = coordinateHistoryRef.current.filter(
      (coord: { lat: number; lon: number; time: number }) =>
        now - coord.time < 1000
    );

    if (
      coordinateHistoryRef.current.some(
        coordinate =>
          Math.abs(coordinate.lat - lat) > 0.25 ||
          longitudeDistance(coordinate.lon, lon) > 0.25
      )
    ) {
      lastStableCoordinatesRef.current = null;
      hasFetchedRef.current = false;
      setDwellTime(0);
      setTargetCoordinates({ lat, lon });
      return;
    }

    console.log(
      "[Dwell Debug] History length:",
      coordinateHistoryRef.current.length,
      "Current coords:",
      lat.toFixed(2),
      lon.toFixed(2)
    );

    // Calculate average position over last 1 second to smooth out jitter
    if (coordinateHistoryRef.current.length > 3) {
      const avgLat =
        coordinateHistoryRef.current.reduce(
          (sum: number, c: { lat: number; lon: number; time: number }) =>
            sum + c.lat,
          0
        ) / coordinateHistoryRef.current.length;
      const avgLon =
        (Math.atan2(
          coordinateHistoryRef.current.reduce(
            (sum, c) => sum + Math.sin((c.lon * Math.PI) / 180),
            0
          ),
          coordinateHistoryRef.current.reduce(
            (sum, c) => sum + Math.cos((c.lon * Math.PI) / 180),
            0
          )
        ) *
          180) /
        Math.PI;

      // Check if position is stable (within 12 degrees)
      const isStable = lastStableCoordinatesRef.current
        ? Math.abs(avgLat - lastStableCoordinatesRef.current.lat) < 12 &&
          Math.abs(avgLon - lastStableCoordinatesRef.current.lon) < 12
        : true;

      console.log(
        "[Dwell Debug] Avg coords:",
        avgLat.toFixed(2),
        avgLon.toFixed(2),
        "Stable:",
        isStable
      );

      if (isStable) {
        // Position is stable, keep dwell timer running
        lastStableCoordinatesRef.current = { lat: avgLat, lon: avgLon };
        // Only update coordinates if they changed significantly to avoid unnecessary re-renders
        const shouldUpdate =
          !targetCoordinates ||
          Math.abs(lat - targetCoordinates.lat) >= 0.00005 ||
          Math.abs(lon - targetCoordinates.lon) >= 0.00005;
        console.log("[Dwell Debug] Should update coords:", shouldUpdate);
        if (shouldUpdate) {
          setTargetCoordinates({ lat, lon });
        }
      } else {
        // Position changed significantly, reset dwell time
        console.log("[Dwell Debug] Position unstable, resetting dwell timer");
        setDwellTime(0);
        hasFetchedRef.current = false;
        lastStableCoordinatesRef.current = { lat: avgLat, lon: avgLon };
        setTargetCoordinates({ lat, lon });
        // Clear country info when moving
        if (countryInfo) {
          clearInfo();
        }
      }
    }
  };

  // Dwell time detection for country info display
  const dwellIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const hasFetchedRef = useRef(false);

  useEffect(() => {
    // Start dwell timer interval once on mount
    console.log("[Dwell Debug] Starting dwell timer interval (once)");

    dwellIntervalRef.current = setInterval(() => {
      if (!lastStableCoordinatesRef.current) {
        setDwellTime(0);
        hasFetchedRef.current = false;
        return;
      }

      setDwellTime(prev => {
        const newTime = prev + 100;
        console.log("[Dwell Debug] Dwell time:", newTime, "ms");

        // Reset hasFetchedRef after 10 seconds to allow re-fetching
        if (newTime > 10000) {
          console.log(
            "[Dwell Debug] Resetting dwell timer and hasFetchedRef after 10s"
          );
          hasFetchedRef.current = false;
          return 0;
        }

        // After 0.8 seconds of dwelling, fetch country info
        if (
          newTime >= 800 &&
          !hasFetchedRef.current &&
          !countryLoading &&
          !countryInfo &&
          !countryError &&
          !countryNotice &&
          lastStableCoordinatesRef.current
        ) {
          console.log(
            "[Dwell Debug] Dwell time reached 0.8s, fetching country info at:",
            lastStableCoordinatesRef.current
          );
          hasFetchedRef.current = true;
          lastLookupCoordinatesRef.current = lastStableCoordinatesRef.current;
          fetchCountryByCoordinates(
            lastStableCoordinatesRef.current.lat,
            lastStableCoordinatesRef.current.lon
          );
        }

        return newTime;
      });
    }, 100);

    return () => {
      if (dwellIntervalRef.current) {
        clearInterval(dwellIntervalRef.current);
      }
    };
  }, [
    countryLoading,
    countryInfo,
    countryError,
    countryNotice,
    fetchCountryByCoordinates,
  ]);

  // Get user's GPS location from sensor data
  useEffect(() => {
    if (!isConnected) {
      setUserLocation(null);
      hasCenteredGpsRef.current = false;
      return;
    }
    const gps = sensorData?.gps;
    if (
      !gps ||
      !Number.isFinite(gps.latitude) ||
      !Number.isFinite(gps.longitude) ||
      Math.abs(gps.latitude) > 90 ||
      Math.abs(gps.longitude) > 180
    )
      return;
    const location = { lat: gps.latitude, lon: gps.longitude };
    setUserLocation(location);
    if (!hasCenteredGpsRef.current) {
      hasCenteredGpsRef.current = true;
      startGpsNavigation(location);
    }
  }, [sensorData, isConnected]);

  // Convert GPS coordinates to globe rotation
  const gpsToRotation = (
    lat: number,
    lon: number
  ): { x: number; y: number; z: number } => {
    // Convert latitude and longitude to radians
    const latRad = (lat * Math.PI) / 180;
    const lonRad = (lon * Math.PI) / 180;

    // Globe rotation to show the specified coordinates at the center
    // The texture is rotated -90° and flipped vertically, so we need to adjust:
    // - Latitude: positive rotation (texture is flipped)
    // - Longitude: add 180° then subtract 90°, then negate
    const rotation = {
      x: latRad, // Positive: texture is vertically flipped
      y: -(lonRad + Math.PI - Math.PI / 2), // Add 180° (π) then subtract 90° (π/2), then negate
      z: 0,
    };

    return rotation;
  };

  const startGpsNavigation = (location: { lat: number; lon: number }) => {
    targetRotationRef.current = gpsToRotation(location.lat, location.lon);
    coordinateHistoryRef.current = [];
    lastStableCoordinatesRef.current = null;
    lastLookupCoordinatesRef.current = null;
    hasFetchedRef.current = false;
    setDwellTime(0);
    clearInfo();
    setIsAutoRotating(true);
  };

  // Move globe to GPS location
  const moveToGPSLocation = () => {
    if (userLocation) startGpsNavigation(userLocation);
  };

  // Auto-rotate to target location
  useEffect(() => {
    if (!isAutoRotating || !targetRotationRef.current) return;

    const interval = setInterval(() => {
      setGlobeRotation(prev => {
        if (!targetRotationRef.current) return prev;

        const current = prev || { x: 0, y: 0, z: 0 };
        const target = targetRotationRef.current;

        // Smooth interpolation (lerp) towards target
        const speed = 0.1;
        const newRotation = {
          x: current.x + (target.x - current.x) * speed,
          y: current.y + (target.y - current.y) * speed,
          z: current.z + (target.z - current.z) * speed,
        };

        // Check if we're close enough to target
        const distance = Math.sqrt(
          Math.pow(target.x - newRotation.x, 2) +
            Math.pow(target.y - newRotation.y, 2) +
            Math.pow(target.z - newRotation.z, 2)
        );

        if (distance < 0.000001) {
          const data = latestSensorDataRef.current;
          const tilt = data?.gravity || data?.accelerometer;
          tiltBaselineRef.current = tilt
            ? {
                x: Math.atan2(tilt.y, tilt.z),
                z: Math.atan2(tilt.x, tilt.z),
                rotationX: target.x,
                rotationZ: target.z,
              }
            : null;
          setIsAutoRotating(false);
          targetRotationRef.current = null;
          return target;
        }

        return newRotation;
      });
    }, 16); // ~60fps

    return () => clearInterval(interval);
  }, [isAutoRotating]);

  const handleConnect = () => {
    connect();
  };

  const handleDisconnect = () => {
    disconnect();
  };

  return (
    <div className="relative w-full h-screen overflow-hidden">
      {/* 3D Globe Background */}
      <Globe3D
        rotation={globeRotation}
        onCrosshairIntersect={handleCrosshairIntersect}
        isConnected={isConnected}
      />

      {/* Starfield overlay pattern */}
      <div
        className="fixed inset-0 pointer-events-none opacity-30"
        style={{
          backgroundImage:
            "url(https://private-us-east-1.manuscdn.com/sessionFile/FR0k0SOyCj3KjskEUDIP6S/sandbox/WV31GOilfbCUuuuJoeLwgv-img-2_1770071150000_na1fn_c3RhcmZpZWxkLWJhY2tncm91bmQ.png?x-oss-process=image/resize,w_1920,h_1920/format,webp/quality,q_80&Expires=1798761600&Policy=eyJTdGF0ZW1lbnQiOlt7IlJlc291cmNlIjoiaHR0cHM6Ly9wcml2YXRlLXVzLWVhc3QtMS5tYW51c2Nkbi5jb20vc2Vzc2lvbkZpbGUvRlIwazBTT3lDajNLanNrRVVESVA2Uy9zYW5kYm94L1dWMzFHT2lsZmJDVXV1dUpvZUx3Z3YtaW1nLTJfMTc3MDA3MTE1MDAwMF9uYTFmbl9jM1JoY21acFpXeGtMV0poWTJ0bmNtOTFibVEucG5nP3gtb3NzLXByb2Nlc3M9aW1hZ2UvcmVzaXplLHdfMTkyMCxoXzE5MjAvZm9ybWF0LHdlYnAvcXVhbGl0eSxxXzgwIiwiQ29uZGl0aW9uIjp7IkRhdGVMZXNzVGhhbiI6eyJBV1M6RXBvY2hUaW1lIjoxNzk4NzYxNjAwfX19XX0_&Key-Pair-Id=K2HSFNDJXOU9YS&Signature=usl7QgmfQohaG4S5UevFt7nfIhVXo1k1nEKvvsbN802rYNe3b-U68nZJmSeQzpRSdtJnoSbBuX8Cj73R6KILDldJo6iv~hT4hFS0kM5WFAUhcg4iQaLEMRt6~prSwxmVUlEZwzLXcrTWBG8jmynBZZhRulE7hOnnGW0ofMQTkFDuAkCemmSbwGfKnTh15FlKKoTISFWkcSSUaX80h0QRz9Iy73~QQM~IJeZtK9pwECIwIXCeOJfBcvTQTrZNt8beyu-4q9HgM4eh3ds4TgaGBtOXyDYFDNAsoGvgGxhp6K5Gn-NYyhYwgh-~j3ir7z1z8CQFOjKr8pmN7cPv5qTKrw__)",
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      />

      {/* Central Crosshair */}
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-20">
        <img
          src="https://private-us-east-1.manuscdn.com/sessionFile/FR0k0SOyCj3KjskEUDIP6S/sandbox/WV31GOilfbCUuuuJoeLwgv_1770071160223_na1fn_Y3Jvc3NoYWlyLXRhcmdldA.png?x-oss-process=image/resize,w_1920,h_1920/format,webp/quality,q_80&Expires=1798761600&Policy=eyJTdGF0ZW1lbnQiOlt7IlJlc291cmNlIjoiaHR0cHM6Ly9wcml2YXRlLXVzLWVhc3QtMS5tYW51c2Nkbi5jb20vc2Vzc2lvbkZpbGUvRlIwazBTT3lDajNLanNrRVVESVA2Uy9zYW5kYm94L1dWMzFHT2lsZmJDVXV1dUpvZUx3Z3ZfMTc3MDA3MTE2MDIyM19uYTFmbl9ZM0p2YzNOb1lXbHlMWFJoY21kbGRBLnBuZz94LW9zcy1wcm9jZXNzPWltYWdlL3Jlc2l6ZSx3XzE5MjAsaF8xOTIwL2Zvcm1hdCx3ZWJwL3F1YWxpdHkscV84MCIsIkNvbmRpdGlvbiI6eyJEYXRlTGVzc1RoYW4iOnsiQVdTOkVwb2NoVGltZSI6MTc5ODc2MTYwMH19fV19&Key-Pair-Id=K2HSFNDJXOU9YS&Signature=qtsmFMw-DwY3LnKmIqOWkDOzISe6hdM5C~EZnn9cp2hhl4yHt83Bay37RPruZye9yaFM5qNZ4mTKA2IS0A3wsS9OmuudnIuAkfb1WuOk2Q9~gdwRFI45rx2iT5GqXQ0dnMn4VechooiyRy~nJWrxa3hsECHJiBhGumK21WuR5STu0g-d6NffGOh8gsD0oTLYzK2~PAHG7Y~CiR0ZpbvKInmJ7Ig-zzGE9pdLTQCuVm8Wq1gHtcwpTE6BPLmwNs~vDMu0zMp0eQY1iXZeYAVyCIMRANtZnbxRB3Pr7DxPq7W4gNrQyoYyKMN62BCnoy2oUCzqafAV3HvJwBXB2rWBMQ__"
          alt="Crosshair"
          className="w-24 h-24 opacity-70"
        />
      </div>

      {/* Dwell Indicator */}
      <DwellIndicator
        progress={Math.min(dwellTime / 800, 1)}
        isActive={
          dwellTime > 0 &&
          !countryInfo &&
          !countryLoading &&
          !countryError &&
          !countryNotice
        }
      />

      {/* Top-left: Title and Info */}
      <div className="fixed top-6 left-6 z-30">
        <div className="holographic-panel rounded-xl p-4 space-y-2">
          <h1 className="text-2xl font-bold glow-text">
            インタラクティブ3D地球儀
          </h1>
          <p className="text-sm text-muted-foreground">
            Cosmic Exploration System
          </p>
          <p className="text-xs text-muted-foreground">
            <a href="../" className="underline">
              デモ一覧
            </a>
            {" · Earth: "}
            <a
              href="https://www.solarsystemscope.com/textures/"
              className="underline"
            >
              Solar System Scope
            </a>
            {" / "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              className="underline"
            >
              CC BY 4.0
            </a>
          </p>
          <p className="text-xs text-muted-foreground">
            {"国判定: "}
            <a
              href="https://www.openstreetmap.org/copyright"
              className="underline"
            >
              © OpenStreetMap contributors
            </a>
          </p>
        </div>
      </div>

      {/* Top-right: Connection Status */}
      <div className="fixed top-6 right-6 z-30">
        <div className="holographic-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-3">
            <div
              className={`relative ${status === "connected" ? "pulse-glow" : ""}`}
            >
              <img
                src="https://private-us-east-1.manuscdn.com/sessionFile/FR0k0SOyCj3KjskEUDIP6S/sandbox/WV31GOilfbCUuuuJoeLwgv_1770071160223_na1fn_Y29ubmVjdGlvbi1pY29u.png?x-oss-process=image/resize,w_1920,h_1920/format,webp/quality,q_80&Expires=1798761600&Policy=eyJTdGF0ZW1lbnQiOlt7IlJlc291cmNlIjoiaHR0cHM6Ly9wcml2YXRlLXVzLWVhc3QtMS5tYW51c2Nkbi5jb20vc2Vzc2lvbkZpbGUvRlIwazBTT3lDajNLanNrRVVESVA2Uy9zYW5kYm94L1dWMzFHT2lsZmJDVXV1dUpvZUx3Z3ZfMTc3MDA3MTE2MDIyM19uYTFmbl9ZMjl1Ym1WamRHbHZiaTFwWTI5dS5wbmc~eC1vc3MtcHJvY2Vzcz1pbWFnZS9yZXNpemUsd18xOTIwLGhfMTkyMC9mb3JtYXQsd2VicC9xdWFsaXR5LHFfODAiLCJDb25kaXRpb24iOnsiRGF0ZUxlc3NUaGFuIjp7IkFXUzpFcG9jaFRpbWUiOjE3OTg3NjE2MDB9fX1dfQ__&Key-Pair-Id=K2HSFNDJXOU9YS&Signature=ilR80fpPL3b3lIMInLpzXAaIHMoHeII4jTLJ64~u7IoB4eH6~LqYv3xB2fB8sT6jdQlLz6ql0tg2MtyJeudqzQ4okq8vgglmQqLpwvcRbKm3Swg8gkb8OTUuXMw4lpCFIIRNw8l0Lzfajwi1cSEbNr8ecOyaDzeiaRJlV9eX2Lvx7SLawDeWo-Zeld1MVnG6jGX~vpfNyCKweoP4~NGg5mACgA-sdSI4~siLGpmmD0ZZ9orERZdI3Gna-fj5B0wyai2VWkFadtzJal4GQYKzzcwxDfT0GKMarzdEbw4beA9783AlLV4tqQYyqMcdoFBvet5j8ZPVb4mhQaQfYB1Evg__"
                alt="Bluetooth"
                className="w-8 h-8"
              />
            </div>
            <div>
              <div className="text-sm font-semibold">
                {status === "disconnected" && "未接続"}
                {status === "connecting" && "接続中..."}
                {status === "connected" && "接続済み"}
                {status === "error" && "エラー"}
              </div>
              <div className="text-xs text-muted-foreground">
                BLEコントローラ
              </div>
            </div>
          </div>

          {!isConnected ? (
            <Button
              onClick={handleConnect}
              disabled={status === "connecting"}
              className="w-full"
              variant="default"
            >
              <Bluetooth className="w-4 h-4 mr-2" />
              {status === "connecting" ? "接続中..." : "コントローラに接続"}
            </Button>
          ) : (
            <Button
              onClick={handleDisconnect}
              className="w-full"
              variant="destructive"
            >
              切断
            </Button>
          )}
        </div>
      </div>

      {/* Bottom-left: Instructions and Target Coordinates */}
      <div className="fixed bottom-6 left-6 z-30 space-y-3">
        {/* Target Coordinates Display */}
        {targetCoordinates && (
          <div
            className="holographic-panel rounded-xl p-4 max-w-sm"
            data-testid="target-coordinates"
          >
            <div className="text-xs font-semibold text-primary mb-2">
              照準位置（地球儀）
            </div>
            <p className="text-xs text-muted-foreground mb-2">
              GPS現在地とは別です。操作すると変化します。
            </p>
            <div className="space-y-2">
              {countryInfo && (
                <div className="text-sm font-bold text-foreground mb-2">
                  {countryInfo.name}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-muted-foreground">緯度</div>
                  <div className="font-mono text-foreground">
                    {targetCoordinates.lat.toFixed(4)}°
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">経度</div>
                  <div className="font-mono text-foreground">
                    {targetCoordinates.lon.toFixed(4)}°
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Instructions */}
        <div className="holographic-panel rounded-xl p-4 max-w-sm">
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
            <div className="space-y-1 text-sm">
              <p className="font-semibold">操作方法</p>
              <p className="text-muted-foreground text-xs">
                1. 「コントローラに接続」をクリック
                <br />
                2. スマートフォンを傾けて地球儀を回転
                <br />
                3. 特定の国に向けると情報が表示されます
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Loading Indicator */}
      {countryLoading && <LoadingIndicator />}

      {/* Country Info Panel */}
      {countryInfo && (
        <CountryInfoPanel
          countryInfo={countryInfo}
          weatherInfo={weatherInfo}
          weatherLoading={weatherLoading}
          onClose={clearInfo}
        />
      )}

      {!countryLoading && (countryError || countryNotice) && (
        <div
          role={countryError ? "alert" : "status"}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 w-full max-w-md px-4"
        >
          <div className="holographic-panel rounded-xl p-6 space-y-3">
            <p className="text-sm">{countryError || countryNotice}</p>
            <div className="flex gap-2">
              {countryError && (
                <Button
                  onClick={() => {
                    const coordinates = lastStableCoordinatesRef.current;
                    if (coordinates) {
                      hasFetchedRef.current = true;
                      lastLookupCoordinatesRef.current = coordinates;
                      void fetchCountryByCoordinates(
                        coordinates.lat,
                        coordinates.lon
                      );
                    }
                  }}
                >
                  再試行
                </Button>
              )}
              <Button variant="outline" onClick={clearInfo}>
                閉じる
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Error notification */}
      {showError && error && (
        <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50">
          <div className="holographic-panel rounded-xl p-6 max-w-md border-destructive">
            <div className="text-destructive font-semibold mb-2">
              接続エラー
            </div>
            <div className="text-sm text-foreground">{error}</div>
          </div>
        </div>
      )}

      {/* Bottom-right: Sensor Data */}
      {isConnected && (
        <div className="fixed bottom-6 right-6 z-30">
          <div className="holographic-panel rounded-xl p-4 space-y-2">
            <div className="text-xs font-semibold text-primary">
              センサーデータ
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-muted-foreground">加速度 X</div>
                <div className="font-mono">
                  {sensorData?.accelerometer?.x.toFixed(2) || "0.00"} m/s²
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">加速度 Y</div>
                <div className="font-mono">
                  {sensorData?.accelerometer?.y.toFixed(2) || "0.00"} m/s²
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">ジャイロ X</div>
                <div className="font-mono">
                  {sensorData?.gyroscope?.x.toFixed(2) || "0.00"} rad/s
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">ジャイロ Y</div>
                <div className="font-mono">
                  {sensorData?.gyroscope?.y.toFixed(2) || "0.00"} rad/s
                </div>
              </div>
            </div>

            {/* GPS Location */}
            {userLocation && (
              <div
                className="mt-3 pt-3 border-t border-border"
                data-testid="gps-coordinates"
              >
                <div className="text-xs font-semibold text-primary mb-2">
                  GPS現在地（Android受信値）
                </div>
                <div className="text-xs space-y-1">
                  <div>
                    <span className="text-muted-foreground">緯度:</span>
                    <span className="font-mono ml-2">
                      {userLocation.lat.toFixed(4)}°
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">経度:</span>
                    <span className="font-mono ml-2">
                      {userLocation.lon.toFixed(4)}°
                    </span>
                  </div>
                </div>
                <Button
                  onClick={moveToGPSLocation}
                  disabled={isAutoRotating}
                  className="w-full mt-2"
                  size="sm"
                  variant="outline"
                >
                  <Navigation className="w-3 h-3 mr-2" />
                  {isAutoRotating ? "移動中..." : "現在地に移動"}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
