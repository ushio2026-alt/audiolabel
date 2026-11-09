import defaults from "../../config/defaults.json";
import type { AppConfig } from "./contracts";
export type IoConcurrency = typeof defaults.performance;
export function ioConcurrency(config?: Pick<AppConfig, "performance">): IoConcurrency {
  return { ...defaults.performance, ...config?.performance };
}
