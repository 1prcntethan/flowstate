import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCTION_CSP } from "../src/main/contentSecurityPolicy";

describe("production content security policy", () => {
  it("keeps scripts on self and allows local fonts plus avatar images", () => {
    expect(PRODUCTION_CSP).toContain("script-src 'self'");
    expect(PRODUCTION_CSP).toContain("font-src 'self'");
    expect(PRODUCTION_CSP).toContain("img-src 'self' data: blob:");
    expect(PRODUCTION_CSP).toContain("https://*.s3.us-west-1.amazonaws.com");
    expect(PRODUCTION_CSP).toContain("connect-src 'self'");
    expect(PRODUCTION_CSP).not.toContain("unsafe-eval");
    expect(PRODUCTION_CSP).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(PRODUCTION_CSP).not.toContain("fonts.googleapis.com");
    expect(PRODUCTION_CSP).not.toContain("fonts.gstatic.com");
  });

  it("self-hosts the font files and drops the Google Fonts links", () => {
    const html = readFileSync(path.join(process.cwd(), "index.html"), "utf8");
    const css = readFileSync(path.join(process.cwd(), "src/index.css"), "utf8");
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).not.toContain("fonts.gstatic.com");
    expect(css).toContain('font-family: "Fustat"');
    expect(css).toContain('font-family: "Red Hat Text"');
    expect(css).toContain("./assets/fonts/fustat-latin.woff2");
    expect(css).toContain("./assets/fonts/red-hat-text-latin.woff2");
    expect(css).toContain("./assets/fonts/red-hat-text-italic-latin.woff2");
  });
});
