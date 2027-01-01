import path from "node:path";
import { describe, expect, it } from "vitest";
import { windowIconPath } from "../src/main/windowIcon";

describe("window icon path", () => {
  it("uses the public icon in development and the packaged renderer icon otherwise", () => {
    expect(windowIconPath("/app", false)).toBe(path.join("/app", "public", "logo512dark.ico"));
    expect(windowIconPath("/app", true)).toBe(
      path.join("/app", ".vite", "renderer", "main_window", "logo512dark.ico"),
    );
  });
});
