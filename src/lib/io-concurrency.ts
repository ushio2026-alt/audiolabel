import type { AppConfig } from "./contracts";
export type IoConcurrency = { catalogConcurrency: number; checkConcurrency: number; repairPreflightConcurrency: number };
export type IoCapabilities = { logicalProcessors: number; maxConcurrency: number; recommended: IoConcurrency };
export function ioCapabilities(processors = typeof navigator === "undefined" ? 1 : navigator.hardwareConcurrency || 1): IoCapabilities {
  const logicalProcessors = Math.max(1, Math.floor(processors));
  const maxConcurrency = Math.max(1, logicalProcessors - 1);
  return { logicalProcessors, maxConcurrency, recommended: {
    catalogConcurrency: Math.ceil(maxConcurrency / 2),
    checkConcurrency: Math.ceil(maxConcurrency / 4),
    repairPreflightConcurrency: Math.ceil(maxConcurrency / 4),
  } };
}
export function ioConcurrency(config?: Pick<AppConfig, "performance">, capabilities = ioCapabilities()): IoConcurrency {
  const limits = { ...capabilities.recommended, ...config?.performance };
  for (const key of Object.keys(limits) as (keyof IoConcurrency)[]) limits[key] = Math.min(capabilities.maxConcurrency, Math.max(1, limits[key]));
  return limits;
}
