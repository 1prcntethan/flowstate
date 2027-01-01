import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

describe("renderer public asset paths", () => {
  it("does not use root-absolute public asset URLs", () => {
    const files = [
      path.join(process.cwd(), "index.html"),
      ...walk(path.join(process.cwd(), "src")).filter((file) => /\.(tsx|ts|css)$/.test(file)),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      if (/src=["']\/[^"']+\.(svg|png|ico|webp|jpg|jpeg|gif)/.test(text)) {
        offenders.push(path.relative(process.cwd(), file));
      }
      if (/url\(["']?\/[^"')]+\.(svg|png|ico|webp|woff2)/.test(text)) {
        offenders.push(path.relative(process.cwd(), file));
      }
    }
    expect(offenders).toEqual([]);
  });
});
