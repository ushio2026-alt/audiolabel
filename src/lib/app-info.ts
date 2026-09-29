import { getName, getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
}

/** Desktop reads the running application; browser previews use build metadata. */
export async function readAppInfo(): Promise<AppInfo> {
  const [name, version] = isTauri()
    ? await Promise.all([getName(), getVersion()])
    : [__APP_NAME__, __APP_VERSION__];
  if (!name.trim() || !version.trim()) throw new Error("Application metadata is empty");
  return { name, version };
}
