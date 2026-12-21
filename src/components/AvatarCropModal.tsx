import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  AVATAR_MAX_ZOOM,
  AVATAR_MIN_ZOOM,
  AVATAR_OUTPUT_SIZE,
  AVATAR_WEBP_QUALITY,
  AVATAR_MAX_BYTES,
  clampCropView,
  cropSourceRect,
  displaySize,
  nextWebpQuality,
  type CropView,
} from "../avatarCrop";
import styles from "./AvatarCropModal.module.css";

type Props = {
  file: File;
  onCancel: () => void;
  onSave: (bytes: ArrayBuffer) => Promise<void>;
};

const VIEWPORT = 280;

async function canvasToWebp(canvas: HTMLCanvasElement): Promise<Blob> {
  let quality = AVATAR_WEBP_QUALITY;
  while (quality >= 0.4) {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/webp", quality);
    });
    if (blob && blob.type === "image/webp" && blob.size > 0 && blob.size <= AVATAR_MAX_BYTES) {
      return blob;
    }
    const next = nextWebpQuality(quality);
    if (next == null) break;
    quality = next;
  }
  throw new Error("Could not compress the photo under 100 KB.");
}

export default function AvatarCropModal({ file, onCancel, onSave }: Props) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(AVATAR_MIN_ZOOM);
  const [offset, setOffset] = useState({ offsetX: 0, offsetY: 0 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const view: CropView = useMemo(
    () =>
      clampCropView({
        imageWidth: natural.width,
        imageHeight: natural.height,
        viewport: VIEWPORT,
        zoom,
        offsetX: offset.offsetX,
        offsetY: offset.offsetY,
      }),
    [natural.height, natural.width, offset.offsetX, offset.offsetY, zoom],
  );

  const size = displaySize(view);

  const reset = () => {
    setZoom(AVATAR_MIN_ZOOM);
    setOffset({ offsetX: 0, offsetY: 0 });
    setError(null);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      x: event.clientX,
      y: event.clientY,
      offsetX: view.offsetX,
      offsetY: view.offsetY,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampCropView({
      ...view,
      offsetX: drag.offsetX + (event.clientX - drag.x),
      offsetY: drag.offsetY + (event.clientY - drag.y),
    });
    setOffset({ offsetX: next.offsetX, offsetY: next.offsetY });
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const save = async () => {
    const image = imageRef.current;
    if (!image || natural.width <= 0) {
      setError("Could not read that photo.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = AVATAR_OUTPUT_SIZE;
      canvas.height = AVATAR_OUTPUT_SIZE;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not crop the photo.");
      const source = cropSourceRect(view);
      context.drawImage(
        image,
        source.sx,
        source.sy,
        source.size,
        source.size,
        0,
        0,
        AVATAR_OUTPUT_SIZE,
        AVATAR_OUTPUT_SIZE,
      );
      const blob = await canvasToWebp(canvas);
      await onSave(await blob.arrayBuffer());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the photo.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={styles.overlay} role="presentation" onClick={onCancel}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-crop-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="avatar-crop-title" className={styles.title}>
          Crop photo
        </h2>
        <p className={styles.helper}>Drag to pan. The circle always stays filled.</p>
        <div
          className={styles.stage}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {objectUrl && (
            <img
              ref={imageRef}
              className={styles.photo}
              src={objectUrl}
              alt=""
              draggable={false}
              onLoad={(event) => {
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                });
                setOffset({ offsetX: 0, offsetY: 0 });
                setZoom(AVATAR_MIN_ZOOM);
              }}
              style={{
                width: size.width || undefined,
                height: size.height || undefined,
                transform: `translate(calc(-50% + ${view.offsetX}px), calc(-50% + ${view.offsetY}px))`,
              }}
            />
          )}
          <div className={styles.mask} aria-hidden="true" />
        </div>
        <label className={styles.zoomLabel}>
          Zoom
          <input
            className={styles.zoom}
            type="range"
            min={AVATAR_MIN_ZOOM}
            max={AVATAR_MAX_ZOOM}
            step={0.01}
            value={zoom}
            onChange={(event) => {
              const nextZoom = Number(event.target.value);
              const next = clampCropView({ ...view, zoom: nextZoom });
              setZoom(next.zoom);
              setOffset({ offsetX: next.offsetX, offsetY: next.offsetY });
            }}
          />
          <span>{zoom.toFixed(1)}×</span>
        </label>
        {error && <p className={styles.error}>{error}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} onClick={reset} disabled={saving}>
            Reset
          </button>
          <button type="button" className={styles.secondary} onClick={onCancel} disabled={saving}>
            Cancel
          </button>
          <button type="button" className={styles.primary} onClick={() => void save()} disabled={saving || natural.width <= 0}>
            {saving ? "Saving…" : "Save avatar"}
          </button>
        </div>
      </div>
    </div>
  );
}
