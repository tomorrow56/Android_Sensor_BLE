/* Holographic panel displaying country information and weather
 * Cosmic Exploration Design: Semi-transparent glass morphism with glow effects
 */

import { X, MapPin, Users, Cloud, Wind, Droplets } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CountryInfo, WeatherInfo } from "@/hooks/useCountryInfo";

interface CountryInfoPanelProps {
  countryInfo: CountryInfo;
  weatherInfo?: WeatherInfo | null;
  weatherLoading?: boolean;
  onClose: () => void;
}

export default function CountryInfoPanel({
  countryInfo,
  weatherInfo,
  weatherLoading = false,
  onClose,
}: CountryInfoPanelProps) {
  return (
    <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 w-full max-w-md px-4">
      <div className="holographic-panel rounded-2xl p-6 space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-400">
        {/* Header with flag and close button */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={countryInfo.flag}
              alt={`${countryInfo.name} flag`}
              className="w-12 h-8 object-cover rounded shadow-lg"
              onError={event => {
                event.currentTarget.hidden = true;
              }}
            />
            <div>
              <h2 className="text-2xl font-bold glow-text">
                {countryInfo.name}
              </h2>
              <p className="text-sm text-muted-foreground">
                {countryInfo.region}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="国情報を閉じる"
            className="flex-shrink-0"
          >
            <X className="w-5 h-5" />
          </Button>
        </div>

        {/* Country Details */}
        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-3 text-sm">
            <MapPin className="w-4 h-4 text-primary" />
            <div>
              <span className="text-muted-foreground">首都:</span>
              <span className="ml-2 font-semibold">{countryInfo.capital}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-sm">
            <Users className="w-4 h-4 text-primary" />
            <div>
              <span className="text-muted-foreground">人口（参考値）:</span>
              <span className="ml-2 font-semibold">
                {countryInfo.population.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="text-sm">
            <span className="text-muted-foreground">言語:</span>
            <span className="ml-2 font-semibold">
              {countryInfo.languages.join(", ")}
            </span>
          </div>

          <div className="text-sm">
            <span className="text-muted-foreground">通貨:</span>
            <span className="ml-2 font-semibold">
              {countryInfo.currencies.join(", ")}
            </span>
          </div>
        </div>

        {/* Weather Information */}
        {weatherLoading && !weatherInfo && (
          <p role="status" className="text-sm text-muted-foreground">
            天気情報を取得中...（国情報は表示済み）
          </p>
        )}
        {weatherInfo && (
          <>
            <div className="border-t border-border pt-4">
              <div className="flex items-center gap-2 mb-3">
                <Cloud className="w-4 h-4 text-primary" />
                <h3 className="text-sm font-semibold">
                  {countryInfo.capital}の天気
                </h3>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="text-3xl font-bold font-display">
                    {weatherInfo.temperature == null
                      ? "—"
                      : `${weatherInfo.temperature}°C`}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {weatherInfo.description}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mt-3 text-xs">
                <div className="flex items-center gap-2">
                  <Droplets className="w-3 h-3 text-primary" />
                  <span className="text-muted-foreground">湿度:</span>
                  <span className="font-semibold">
                    {weatherInfo.humidity == null
                      ? "—"
                      : `${weatherInfo.humidity}%`}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Wind className="w-3 h-3 text-primary" />
                  <span className="text-muted-foreground">風速:</span>
                  <span className="font-semibold">
                    {weatherInfo.windSpeed == null
                      ? "—"
                      : `${weatherInfo.windSpeed} km/h`}
                  </span>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Footer hint */}
        <div className="text-xs text-muted-foreground text-center pt-2 border-t border-border">
          <p>コントローラを動かして他の国を探索</p>
          <p className="mt-1">
            国情報は2021-10-02収録の参考データです。
            <a
              className="underline"
              href={`${import.meta.env.BASE_URL}data/countries-v2.json`}
            >
              公開データ
            </a>
            {" / "}
            <a
              className="underline"
              href={`${import.meta.env.BASE_URL}data/LICENSE.txt`}
            >
              MPL-2.0
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
