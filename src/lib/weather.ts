/**
 * Weather from Open-Meteo (free, no key), fetched straight from the browser.
 * Forecasts reach 16 days ahead; beyond that we say so instead of guessing.
 */
import type { Weather } from "./outfits/rules";

export interface Place {
  name: string;
  country?: string;
  admin?: string;
  lat: number;
  lon: number;
  timezone?: string;
}

export class WeatherError extends Error {}

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new WeatherError("The weather service could not be reached. Check your connection.");
  }
  if (!r.ok) throw new WeatherError(`The weather service answered ${r.status}. Try again later.`);
  return r.json() as Promise<T>;
}

export async function findPlace(query: string, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const j = await get<{ results?: { name: string; country?: string; admin1?: string; latitude: number; longitude: number; timezone?: string }[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`,
    signal,
  );
  return (j.results ?? []).map((p) => ({ name: p.name, country: p.country, admin: p.admin1, lat: p.latitude, lon: p.longitude, timezone: p.timezone }));
}

export async function placeFromCoords(lat: number, lon: number): Promise<Place> {
  return { name: `${lat.toFixed(2)}, ${lon.toFixed(2)}`, lat, lon };
}

export interface DayWeather extends Weather {
  date: string;
  summary: string;
}

const CODES: Record<number, string> = {
  0: "clear",
  1: "mostly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "freezing fog",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  66: "freezing rain",
  67: "freezing rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  77: "snow grains",
  80: "showers",
  81: "showers",
  82: "violent showers",
  85: "snow showers",
  86: "snow showers",
  95: "thunderstorm",
  96: "thunderstorm with hail",
  99: "thunderstorm with hail",
};

const cache = new Map<string, { at: number; days: DayWeather[] }>();

/** Daily forecast for up to 16 days from today. */
export async function forecast(place: Place, signal?: AbortSignal): Promise<DayWeather[]> {
  const k = `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
  const c = cache.get(k);
  if (c && Date.now() - c.at < 30 * 60_000) return c.days;
  const j = await get<{ daily?: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_probability_max: (number | null)[]; precipitation_sum: number[]; wind_speed_10m_max: number[]; weather_code: number[] } }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,weather_code&timezone=auto&forecast_days=16`,
    signal,
  );
  const d = j.daily;
  if (!d) throw new WeatherError("The weather service returned no forecast for this place.");
  const days = d.time.map((date, i) => ({
    date,
    max: d.temperature_2m_max[i],
    min: d.temperature_2m_min[i],
    rain: d.precipitation_probability_max[i] ?? (d.precipitation_sum[i] > 1 ? 70 : 10),
    precip: d.precipitation_sum[i],
    wind: d.wind_speed_10m_max[i],
    code: d.weather_code[i],
    summary: CODES[d.weather_code[i]] ?? "mixed",
  }));
  cache.set(k, { at: Date.now(), days });
  return days;
}

export async function weatherOn(place: Place, date: string, signal?: AbortSignal): Promise<DayWeather | null> {
  const days = await forecast(place, signal);
  return days.find((d) => d.date === date) ?? null;
}

export const describe = (w: DayWeather) => `${w.summary}, ${Math.round(w.min)}–${Math.round(w.max)}°C, ${Math.round(w.rain)}% chance of rain`;
