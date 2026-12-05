/* Hook for fetching country information and weather data
 * Uses REST Countries API and OpenWeatherMap API
 */

import { useState, useCallback } from "react";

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
  temperature: number;
  description: string;
  icon: string;
  humidity: number;
  windSpeed: number;
}

export function useCountryInfo() {
  const [countryInfo, setCountryInfo] = useState<CountryInfo | null>(null);
  const [weatherInfo, setWeatherInfo] = useState<WeatherInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCountryByCoordinates = useCallback(
    async (lat: number, lon: number) => {
      setLoading(true);
      setError(null);

      try {
        // Use reverse geocoding API to get country from coordinates
        // For simplicity, we'll use a public API that doesn't require authentication
        const geoResponse = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=3`
        );

        if (!geoResponse.ok) {
          throw new Error("Failed to fetch location data");
        }

        const geoData = await geoResponse.json();
        const countryCode = geoData.address?.country_code?.toUpperCase();

        if (!countryCode) {
          // Silently handle ocean or uninhabited areas - not an error
          setLoading(false);
          return;
        }

        // Fetch country details from REST Countries API
        const countryResponse = await fetch(
          `https://restcountries.com/v3.1/alpha/${countryCode}`
        );

        if (!countryResponse.ok) {
          throw new Error("Failed to fetch country information");
        }

        const countryData = await countryResponse.json();
        const country = countryData[0];

        const info: CountryInfo = {
          name: country.name.common,
          capital: country.capital?.[0] || "N/A",
          population: country.population,
          region: country.region,
          flag: country.flags.svg,
          languages: Object.values(country.languages || {}),
          currencies: Object.keys(country.currencies || {}),
        };

        setCountryInfo(info);

        // Fetch weather for capital city
        if (country.capital?.[0]) {
          await fetchWeather(country.capital[0]);
        }

        setLoading(false);
      } catch (err) {
        console.error("Error fetching country info:", err);
        setError(
          err instanceof Error
            ? err.message
            : "Failed to fetch country information"
        );
        setLoading(false);
      }
    },
    []
  );

  const fetchWeather = async (city: string) => {
    try {
      console.log("Fetching weather for:", city);
      // Note: In production, you should use a backend proxy to hide API keys
      // For demo purposes, we'll use a free tier that doesn't require authentication
      const response = await fetch(
        `https://wttr.in/${encodeURIComponent(city)}?format=j1`
      );

      console.log("Weather API response status:", response.status);

      if (!response.ok) {
        console.error(
          "Weather API error:",
          response.status,
          response.statusText
        );
        throw new Error("Failed to fetch weather data");
      }

      const data = await response.json();
      console.log("Weather data received:", data);

      if (!data.current_condition || data.current_condition.length === 0) {
        console.error("No current condition data in response");
        return;
      }

      const current = data.current_condition[0];

      const weather: WeatherInfo = {
        temperature: parseInt(current.temp_C),
        description: current.weatherDesc[0].value,
        icon: current.weatherIconUrl[0].value,
        humidity: parseInt(current.humidity),
        windSpeed: parseInt(current.windspeedKmph),
      };

      console.log("Weather info set:", weather);
      setWeatherInfo(weather);
    } catch (err) {
      console.error("Error fetching weather:", err);
      // Don't set error for weather failure, just log it
      // Set a fallback weather info to show something
      setWeatherInfo({
        temperature: 0,
        description: "天気情報を取得できませんでした",
        icon: "",
        humidity: 0,
        windSpeed: 0,
      });
    }
  };

  const clearInfo = useCallback(() => {
    setCountryInfo(null);
    setWeatherInfo(null);
    setError(null);
  }, []);

  return {
    countryInfo,
    weatherInfo,
    loading,
    error,
    fetchCountryByCoordinates,
    clearInfo,
  };
}
