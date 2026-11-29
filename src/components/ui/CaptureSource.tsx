"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconCamera, IconUpload } from "@/components/icons";

export interface CaptureError {
  title: string;
  body: string;
}

/** Draws a source onto a canvas whose long side is between minSide and maxSide pixels. */
export function toCanvas(src: CanvasImageSource, w: number, h: number, maxSide = 2000, minSide = 0): HTMLCanvasElement {
  const long = Math.max(w, h);
  const scale = Math.min(maxSide / long, Math.max(1, minSide / long));
  const c = document.createElement("canvas");
  c.width = Math.round(w * scale);
  c.height = Math.round(h * scale);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function cameraError(e: unknown): CaptureError {
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError") return { title: "Camera access was blocked.", body: "Allow the camera for this site in the browser settings, or upload a photo instead." };
  if (name === "SecurityError") return { title: "The camera needs a secure connection.", body: "Open the app over https, or upload a photo instead." };
  return { title: "The camera is not available.", body: "Use another device, or upload a photo instead." };
}

/**
 * The one way to take or choose a photo in the app: a primary "Use the camera" button, a secondary
 * "Upload a photo" button, and a live preview with a guide frame. The image stays in the browser.
 */
export function CaptureSource({
  aspect,
  onCapture,
  onError,
  facing = "environment",
  hint,
  uploadLabel = "Upload a photo",
  cameraLabel = "Use the camera",
  takeLabel = "Take photo",
  disabled = false,
  maxSide = 2000,
  minSide = 0,
  onCameraChange,
}: {
  aspect: number;
  onCapture: (canvas: HTMLCanvasElement) => void;
  onError: (err: CaptureError) => void;
  facing?: "environment" | "user";
  hint: string;
  uploadLabel?: string;
  cameraLabel?: string;
  takeLabel?: string;
  disabled?: boolean;
  maxSide?: number;
  minSide?: number;
  onCameraChange?: (on: boolean) => void;
}) {
  const fileId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [live, setLive] = useState(false);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setLive(false);
  }, []);

  useEffect(() => stop, [stop]);
  useEffect(() => onCameraChange?.(live), [live, onCameraChange]);

  async function start() {
    setLive(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("no camera", window.isSecureContext ? "NotFoundError" : "SecurityError");
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      streamRef.current = stream;
      const v = videoRef.current;
      if (!v) return stop();
      v.srcObject = stream;
      await v.play().catch(() => undefined);
    } catch (e) {
      stop();
      onError(cameraError(e));
    }
  }

  function take() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = toCanvas(v, v.videoWidth, v.videoHeight, maxSide, minSide);
    stop();
    onCapture(c);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onError({ title: "This file is not a photo.", body: "Choose a JPEG or PNG photo." });
      return;
    }
    try {
      const bmp = await createImageBitmap(file);
      const c = toCanvas(bmp, bmp.width, bmp.height, maxSide, minSide);
      bmp.close();
      onCapture(c);
    } catch {
      onError({ title: "This photo could not be opened.", body: "Take a new photo, or choose another file." });
    }
  }

  if (live)
    return (
      <div className="flex flex-col gap-3">
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={videoRef} muted playsInline className={`aspect-[4/3] w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} aria-label="Camera view" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center p-[6%]">
            <div
              className="max-h-full w-full max-w-full rounded-lg border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
              style={{ aspectRatio: String(aspect), maxWidth: aspect < 1 ? "62%" : "100%" }}
            />
          </div>
        </div>
        <p role="status" className="text-sm text-muted">
          {hint}
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn btn-primary" onClick={take}>
            <IconCamera size={18} />
            {takeLabel}
          </button>
          <button type="button" className="btn btn-secondary" onClick={stop}>
            Cancel
          </button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <button type="button" className="btn btn-primary" disabled={disabled} onClick={() => void start()}>
        <IconCamera size={18} />
        {cameraLabel}
      </button>
      <label htmlFor={fileId} className={`btn btn-secondary focus-within:ring-2 ${disabled ? "pointer-events-none opacity-50" : ""}`} aria-disabled={disabled}>
        <IconUpload size={18} />
        {uploadLabel}
      </label>
      <input id={fileId} type="file" accept="image/*" className="sr-only" disabled={disabled} onChange={(e) => void onFile(e)} />
    </div>
  );
}
