/* Hook for fetching country information and weather data
 * Uses REST Countries API and OpenWeatherMap API
 */

import { useState, useCallback, useEffect, useRef } from "react";

export interface CountryInfo {
  name: string;
  capital: string;
  population: number;
  region: string;
  flag: string;
  languages: string[];
  currencies: string[];
}

export interface WeatherInfo {
  temperature: number | null;
  description: string;
  icon: string;
  humidity: number | null;
  windSpeed: number | null;
}

interface CountryRecord {
  alpha2Code: string;
  name: string;
  capital?: string;
  population: number;
  region: string;
  languages?: { name: string }[];
  currencies?: { code: string }[];
}

const REQUEST_TIMEOUT_MS = 10000;

const fetchJson = async <T>(url: string, signal: AbortSignal): Promise<T> => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", abort);
  }
};

export function useCountryInfo() {
  const [countryInfo, setCountryInfo] = useState<CountryInfo | null>(null);
  const [weatherInfo, setWeatherInfo] = useState<WeatherInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const countriesRef = useRef<CountryRecord[] | null>(null);

  useEffect(() => () => requestRef.current?.abort(), []);

  const fetchCountryByCoordinates = useCallback(
    async (lat: number, lon: number) => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      const { signal } = controller;
      setLoading(true);
      setError(null);
      setNotice(null);
      setCountryInfo(null);
      setWeatherInfo(null);
      setWeatherLoading(false);

      try {
        // Use reverse geocoding API to get country from coordinates
        // For simplicity, we'll use a public API that doesn't require authentication
        const geoData = await fetchJson<{
          address?: { country_code?: string };
        }>(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=3`,
          signal
        );
        if (signal.aborted) return;
        const countryCode = geoData.address?.country_code?.toUpperCase();

        if (!countryCode) {
          // Silently handle ocean or uninhabited areas - not an error
          setNotice("この地点の国情報は見つかりません（海上など）。");
          return;
        }
        if (!/^[A-Z]{2}$/.test(countryCode)) {
          throw new Error("国コードの形式が正しくありません");
        }

        // Fetch country details from REST Countries API
        const countries =
          countriesRef.current ??
          (await fetchJson<CountryRecord[]>(
            `${import.meta.env.BASE_URL}data/countries-v2.json`,
            signal
          ));
        if (signal.aborted) return;
        if (!Array.isArray(countries)) {
          throw new Error("国情報データの形式が正しくありません");
        }
        countriesRef.current = countries;
        const country = countries.find(item => item.alpha2Code === countryCode);
        if (!country)
          throw new Error(`国コード ${countryCode} の収録データがありません`);

        const info: CountryInfo = {
          name: country.name,
          capital: country.capital || "N/A",
          population: country.population,
          region: country.region,
          flag: `https://flagcdn.com/${countryCode.toLowerCase()}.svg`,
          languages: (country.languages || []).map(language => language.name),
          currencies: (country.currencies || []).map(currency => currency.code),
        };

        setCountryInfo(info);
        setLoading(false);

        // Fetch weather for capital city
        if (country.capital) {
          void fetchWeather(country.capital, signal);
        }
      } catch (err) {
        if (signal.aborted) return;
        console.error("Error fetching country info:", err);
        const detail =
          err instanceof Error && err.name === "AbortError"
            ? "通信がタイムアウトしました"
            : "通信状況と国情報データの配信を確認してください";
        setError(`国情報を取得できませんでした。${detail}。再試行できます。`);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    []
  );

  const fetchWeather = async (city: string, signal: AbortSignal) => {
    setWeatherLoading(true);
    try {
      console.log("Fetching weather for:", city);
      // Note: In production, you should use a backend proxy to hide API keys
      // For demo purposes, we'll use a free tier that doesn't require authentication
      const data = await fetchJson<{
        current_condition?: {
          temp_C: string;
          weatherDesc: { value: string }[];
          weatherIconUrl?: { value: string }[];
          humidity: string;
          windspeedKmph: string;
        }[];
      }>(`https://wttr.in/${encodeURIComponent(city)}?format=j1`, signal);
      if (signal.aborted) return;
      const current = data.current_condition?.[0];
      if (!current) throw new Error("天気情報がありません");
      const weather: WeatherInfo = {
        temperature: parseFloat(current.temp_C),
        description: current.weatherDesc[0].value,
        icon: current.weatherIconUrl?.[0]?.value || "",
        humidity: parseFloat(current.humidity),
        windSpeed: parseFloat(current.windspeedKmph),
      };
      if (
        ![weather.temperature, weather.humidity, weather.windSpeed].every(
          Number.isFinite
        )
      ) {
        throw new Error("天気情報の数値が正しくありません");
      }
      setWeatherInfo(weather);
    } catch (err) {
      if (signal.aborted) return;
      console.error("Error fetching weather:", err);
      // Don't set error for weather failure, just log it
      // Set a fallback weather info to show something
      setWeatherInfo({
        temperature: null,
        description: "天気情報を取得できませんでした",
        icon: "",
        humidity: null,
        windSpeed: null,
      });
    } finally {
      if (!signal.aborted) setWeatherLoading(false);
    }
  };

  const clearInfo = useCallback(() => {
    requestRef.current?.abort();
    setCountryInfo(null);
    setWeatherInfo(null);
    setError(null);
    setNotice(null);
    setLoading(false);
    setWeatherLoading(false);
  }, []);

  return {
    countryInfo,
    weatherInfo,
    loading,
    weatherLoading,
    error,
    notice,
    fetchCountryByCoordinates,
    clearInfo,
  };
}
