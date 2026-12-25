export const AVATAR_OUTPUT_SIZE = 256;
export const AVATAR_MAX_BYTES = 102400;
export const AVATAR_MIN_ZOOM = 1;
export const AVATAR_MAX_ZOOM = 3;
export const AVATAR_WEBP_QUALITY = 0.82;
export const AVATAR_WEBP_QUALITY_MIN = 0.4;
export const AVATAR_WEBP_QUALITY_STEP = 0.08;

export type CropView = {
  imageWidth: number;
  imageHeight: number;
  viewport: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
};

export type DisplaySize = {
  width: number;
  height: number;
  scale: number;
};

export type SourceCrop = {
  sx: number;
  sy: number;
  size: number;
};

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return AVATAR_MIN_ZOOM;
  return Math.min(AVATAR_MAX_ZOOM, Math.max(AVATAR_MIN_ZOOM, zoom));
}

export function coverScale(imageWidth: number, imageHeight: number, viewport: number): number {
  if (imageWidth <= 0 || imageHeight <= 0 || viewport <= 0) return 1;
  return Math.max(viewport / imageWidth, viewport / imageHeight);
}

export function displaySize(view: Pick<CropView, "imageWidth" | "imageHeight" | "viewport" | "zoom">): DisplaySize {
  const scale = coverScale(view.imageWidth, view.imageHeight, view.viewport) * clampZoom(view.zoom);
  return {
    width: view.imageWidth * scale,
    height: view.imageHeight * scale,
    scale,
  };
}

export function clampOffset(
  offsetX: number,
  offsetY: number,
  displayWidth: number,
  displayHeight: number,
  viewport: number,
): { offsetX: number; offsetY: number } {
  const maxX = Math.max(0, (displayWidth - viewport) / 2);
  const maxY = Math.max(0, (displayHeight - viewport) / 2);
  const x = Number.isFinite(offsetX) ? offsetX : 0;
  const y = Number.isFinite(offsetY) ? offsetY : 0;
  const clampedX = Math.min(maxX, Math.max(-maxX, x));
  const clampedY = Math.min(maxY, Math.max(-maxY, y));
  return {
    offsetX: clampedX === 0 ? 0 : clampedX,
    offsetY: clampedY === 0 ? 0 : clampedY,
  };
}

export function clampCropView(view: CropView): CropView {
  const zoom = clampZoom(view.zoom);
  const size = displaySize({ ...view, zoom });
  const offset = clampOffset(view.offsetX, view.offsetY, size.width, size.height, view.viewport);
  return { ...view, zoom, ...offset };
}

export function cropSourceRect(view: CropView): SourceCrop {
  const clamped = clampCropView(view);
  const size = displaySize(clamped);
  const left = (clamped.viewport - size.width) / 2 + clamped.offsetX;
  const top = (clamped.viewport - size.height) / 2 + clamped.offsetY;
  return {
    sx: (0 - left) / size.scale,
    sy: (0 - top) / size.scale,
    size: clamped.viewport / size.scale,
  };
}

export function nextWebpQuality(quality: number): number | null {
  const next = Math.round((quality - AVATAR_WEBP_QUALITY_STEP) * 100) / 100;
  return next >= AVATAR_WEBP_QUALITY_MIN ? next : null;
}

export function avatarInitials(name: string | null | undefined): string {
  const text = (name ?? "").trim().replace(/^@+/, "");
  if (!text) return "?";
  const parts = text.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase();
  }
  return text.slice(0, 2).toUpperCase();
}
