import { describe, expect, it } from "vitest";
import { customSessionMinutes } from "../src/sessionDuration";

describe("custom session length", () => {
  it("accepts whole minutes from 1 to 480 and rejects values outside that range", () => {
    expect(customSessionMinutes("1")).toBe(1);
    expect(customSessionMinutes("480")).toBe(480);
    expect(customSessionMinutes("45")).toBe(45);
    expect(customSessionMinutes("0")).toBe(0);
    expect(customSessionMinutes("481")).toBe(0);
    expect(customSessionMinutes("9999")).toBe(0);
    expect(customSessionMinutes("")).toBe(0);
    expect(customSessionMinutes("12.5")).toBe(0);
  });
});
