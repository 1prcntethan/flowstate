import { describe, expect, it } from "vitest";
import {
  AVATAR_MAX_ZOOM,
  AVATAR_MIN_ZOOM,
  avatarInitials,
  clampCropView,
  clampOffset,
  clampZoom,
  coverScale,
  cropSourceRect,
  displaySize,
  nextWebpQuality,
} from "../src/avatarCrop";

describe("avatar crop geometry", () => {
  it("covers the crop circle at 1x and grows with zoom", () => {
    expect(coverScale(400, 200, 200)).toBe(1);
    const base = displaySize({ imageWidth: 400, imageHeight: 200, viewport: 200, zoom: 1 });
    expect(base.width).toBe(400);
    expect(base.height).toBe(200);
    const zoomed = displaySize({ imageWidth: 400, imageHeight: 200, viewport: 200, zoom: 2 });
    expect(zoomed.width).toBe(800);
    expect(zoomed.height).toBe(400);
  });

  it("clamps zoom to 1x–3x and pan so the image always covers the circle", () => {
    expect(clampZoom(0.2)).toBe(AVATAR_MIN_ZOOM);
    expect(clampZoom(9)).toBe(AVATAR_MAX_ZOOM);
    expect(clampOffset(500, -500, 400, 200, 200)).toEqual({ offsetX: 100, offsetY: 0 });
    const clamped = clampCropView({
      imageWidth: 400,
      imageHeight: 200,
      viewport: 200,
      zoom: 1,
      offsetX: 80,
      offsetY: 40,
    });
    expect(clamped.offsetX).toBe(80);
    expect(clamped.offsetY).toBe(0);
  });

  it("maps the crop circle back onto source pixels", () => {
    const crop = cropSourceRect({
      imageWidth: 400,
      imageHeight: 200,
      viewport: 200,
      zoom: 1,
      offsetX: 0,
      offsetY: 0,
    });
    expect(crop.sx).toBe(100);
    expect(crop.sy).toBe(0);
    expect(crop.size).toBe(200);
  });

  it("steps WebP quality down and builds initials", () => {
    expect(nextWebpQuality(0.82)).toBe(0.74);
    expect(nextWebpQuality(0.4)).toBeNull();
    expect(avatarInitials("@maya")).toBe("MA");
    expect(avatarInitials("Night Owl")).toBe("NO");
    expect(avatarInitials("")).toBe("?");
  });
});
