import path from "node:path";

/** Window icon inside the app path. Packaged files live in the Vite renderer output. */
export function windowIconPath(appPath: string, packaged: boolean): string {
  if (packaged) {
    return path.join(appPath, ".vite", "renderer", "main_window", "logo512dark.ico");
  }
  return path.join(appPath, "public", "logo512dark.ico");
}
