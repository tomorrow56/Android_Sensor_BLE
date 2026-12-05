import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import 'leaflet/dist/leaflet.css';
import { useEffect } from 'react';
import L from 'leaflet';

// Fix for default marker icon in React Leaflet
import icon from 'leaflet/dist/images/marker-icon.png';
import iconShadow from 'leaflet/dist/images/marker-shadow.png';

let DefaultIcon = L.icon({
    iconUrl: icon,
    shadowUrl: iconShadow,
    iconSize: [25, 41],
    iconAnchor: [12, 41]
});

L.Marker.prototype.options.icon = DefaultIcon;

interface MapCardProps {
  latitude?: number;
  longitude?: number;
  altitude?: number;
  accuracy?: number;
  className?: string;
}

// Component to update map center when coordinates change
function MapUpdater({ lat, lng }: { lat: number; lng: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], map.getZoom());
  }, [lat, lng, map]);
  return null;
}

export function MapCard({
  latitude,
  longitude,
  altitude,
  accuracy,
  className
}: MapCardProps) {

  // Default to Tokyo if no coordinates
  const lat = latitude ?? 35.6895;
  const lng = longitude ?? 139.6917;
  const hasLocation = latitude !== undefined && longitude !== undefined;

  return (
    <Card className={cn("backdrop-blur-md bg-card/50 border-white/10 shadow-lg overflow-hidden flex flex-col", className)}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2 bg-card/30 z-10">
        <CardTitle className="text-sm font-medium text-muted-foreground font-mono tracking-wider uppercase flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" />
          GPS Location
        </CardTitle>
        <span className="text-xs font-mono text-muted-foreground">
          ACCURACY: {accuracy?.toFixed(1) ?? "--"} M
        </span>
      </CardHeader>

      <div className="flex-1 relative min-h-[300px] w-full">
        <MapContainer
          center={[lat, lng]}
          zoom={15}
          scrollWheelZoom={true}
          style={{ height: '100%', width: '100%', zIndex: 0 }}
        >
          {/* Light mode styled map tiles from CartoDB (Positron) */}
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
            url="https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png"
          />

          {hasLocation && (
            <>
              <Marker position={[lat, lng]}>
                <Popup>
                  <div className="font-mono text-xs">
                    Lat: {lat.toFixed(6)}<br />
                    Lng: {lng.toFixed(6)}<br />
                    Alt: {altitude?.toFixed(1) ?? "--"}m
                  </div>
                </Popup>
              </Marker>
              <MapUpdater lat={lat} lng={lng} />
            </>
          )}
        </MapContainer>

        {/* Overlay data */}
        <div className="absolute bottom-4 left-4 right-4 grid grid-cols-3 gap-2 z-[400]">
          <div className="bg-black/60 backdrop-blur-sm rounded-lg p-2 border border-white/10 text-center">
            <span className="text-[10px] text-muted-foreground font-mono block">LAT</span>
            <span className="text-sm font-mono font-bold text-white">
              {latitude?.toFixed(4) ?? "--"}
            </span>
          </div>
          <div className="bg-black/60 backdrop-blur-sm rounded-lg p-2 border border-white/10 text-center">
            <span className="text-[10px] text-muted-foreground font-mono block">LNG</span>
            <span className="text-sm font-mono font-bold text-white">
              {longitude?.toFixed(4) ?? "--"}
            </span>
          </div>
          <div className="bg-black/60 backdrop-blur-sm rounded-lg p-2 border border-white/10 text-center">
            <span className="text-[10px] text-muted-foreground font-mono block">ALT</span>
            <span className="text-sm font-mono font-bold text-white">
              {altitude?.toFixed(0) ?? "--"}m
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
