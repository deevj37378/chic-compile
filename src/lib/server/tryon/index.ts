import "server-only";
import { clothsy } from "./clothsy";
import { fashn } from "./fashn";
import type { EngineId, TryOnEngine } from "./types";

export const ENGINES: Record<EngineId, TryOnEngine> = { clothsy, fashn };

export function engine(id: unknown): TryOnEngine {
  return id === "fashn" ? fashn : clothsy;
}

export * from "./types";
