"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/components/api";
import { Banner } from "@/components/ui/Banner";
import { IconCamera, IconCheck, IconCross } from "@/components/icons";
import type { FaceCheckOutput } from "@/lib/face/contracts";
import { CaptureSource, type CaptureError } from "@/components/ui/CaptureSource";

export type FaceMode = "live" | "card";

type CamState = { kind: "idle" } | { kind: "starting" } | { kind: "live" } | { kind: "error"; message: string };
type Phase = { kind: "ready" } | { kind: "checking" } | { kind: "done"; out: FaceCheckOutput } | { kind: "error"; message: string };

const FRAMES = 3;
const FRAME_GAP_MS = 300;

function cameraError(e: unknown): string {
  if (typeof window !== "undefined" && !window.isSecureContext)
    return "The camera only works on a secure (https) address. Use another check.";
  const name = e instanceof DOMException ? e.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "Camera permission was refused. Allow the camera in the browser, or use another check.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device. Use another check.";
  if (name === "NotReadableError") return "The camera is in use by another app. Close it and try again, or use another check.";
  return "The camera could not start. Use another check.";
}

export function resultText(out: FaceCheckOutput, mode: FaceMode): { tone: "success" | "danger" | "warn" | "info"; title: string; body: string } {
  const subject = mode === "card" ? "Photo on the ID" : "Face";
  if (out.outcome === "unavailable")
    return out.reason === "not_enrolled"
      ? { tone: "info", title: "No photo on file to compare with", body: "Use another check." }
      : { tone: "info", title: "Face check is not available right now", body: "Use another check." };
  if (out.outcome === "inconclusive") {
    if (out.reason === "replay_suspected")
      return { tone: "danger", title: "Not accepted: this looks like a photo, not a person", body: "Capture the patient in person, or use another check. This has been recorded." };
    if (out.reason === "grey_zone")
      return { tone: "warn", title: "Not sure: the match is too weak", body: "Use another check. Do not treat this as a match." };
    if (out.reason === "several_faces") return { tone: "warn", title: "More than one face in the picture", body: "Only the patient should be in view. Try again." };
    if (out.reason === "turned") return { tone: "warn", title: "Could not read a face: the face is turned", body: "Ask the patient to look straight at the camera and try again." };
    if (out.reason === "too_small") return { tone: "warn", title: "Could not read a face: too far away", body: mode === "card" ? "Hold the card closer so the photo fills more of the view." : "Move the camera closer and try again." };
    return {
      tone: "warn",
      title: mode === "card" ? "Could not read the ID photo" : "Could not read a face",
      body: "Try again in better light, holding the camera still.",
    };
  }
  const advisory = out.advisory ? " Advice only for a newborn: this does not count. Confirm with the mother's band." : "";
  if (out.outcome === "match")
    return {
      tone: out.advisory ? "info" : "success",
      title: mode === "card" ? "Photo on the ID matches" : "Face matches the photo on file",
      body: (mode === "card" && out.comparedWith === "live_capture" ? "Compared with the face just captured." : "Compared with the photo on file.") + advisory,
    };
  return {
    tone: out.advisory ? "info" : "danger",
    title: mode === "card" ? "Photo on the ID does not match" : "Does not match: check another identifier",
    body: (out.advisory ? "" : `${subject} and record may belong to different people. Do not continue on this check alone.`) + advisory,
  };
}

function jpegBase64(src: HTMLCanvasElement, width: number): string {
  const c = document.createElement("canvas");
  const scale = Math.min(1, width / src.width);
  c.width = Math.round(src.width * scale);
  c.height = Math.round(src.height * scale);
  c.getContext("2d")?.drawImage(src, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  c.width = 0;
  src.width = 0;
  return url.slice(url.indexOf(",") + 1);
}

/** The ID card photo: camera or an uploaded photo of the card, compared on the server and never stored. */
function CardPhotoCheck({ patientId, onResult }: { patientId: string; onResult: (out: FaceCheckOutput | null) => void }) {
  const resultRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const [captureError, setCaptureError] = useState<CaptureError | null>(null);

  useEffect(() => {
    if (phase.kind === "done" || phase.kind === "error") resultRef.current?.focus();
  }, [phase.kind]);

  async function check(canvas: HTMLCanvasElement) {
    setCaptureError(null);
    setPhase({ kind: "checking" });
    const res = await api<FaceCheckOutput>(`/api/patients/${patientId}/id-face`, { body: { image: jpegBase64(canvas, 640) } });
    setPhase(res.ok ? { kind: "done", out: res.data } : { kind: "error", message: res.message });
  }

  const done = phase.kind === "done" ? phase.out : null;
  const text = done ? resultText(done, "card") : null;
  const final = done && done.outcome !== "inconclusive";

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="font-semibold">Check the photo on the ID card</p>
        <p className="text-[0.8125rem] text-muted">The picture is compared on this hospital&apos;s server and then deleted. It is never saved.</p>
      </div>
      {!final && phase.kind !== "checking" && (
        <CaptureSource
          aspect={1.586}
          maxSide={1280}
          hint="Hold the ID card flat, photo side up, filling most of the frame."
          uploadLabel="Upload a photo of the card"
          onCapture={(c) => void check(c)}
          onError={setCaptureError}
        />
      )}
      {phase.kind === "checking" && (
        <p role="status" className="text-sm text-muted">
          Comparing the photo
        </p>
      )}
      {captureError && (
        <Banner tone="warn" title={captureError.title}>
          {captureError.body}
        </Banner>
      )}
      {(phase.kind === "done" || phase.kind === "error") && (
        <div ref={resultRef} tabIndex={-1} role="status" aria-live="polite" data-testid="face-result-card" data-outcome={done?.outcome ?? "error"} data-advisory={done?.advisory ? "true" : "false"}>
          {text ? (
            <Banner tone={text.tone} title={text.title}>
              {text.body}
            </Banner>
          ) : (
            <Banner tone="danger" title="The check could not be done">
              {phase.kind === "error" ? phase.message : ""}
            </Banner>
          )}
        </div>
      )}
      {final && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <button type="button" className="btn btn-primary" onClick={() => onResult(done)}>
            {done.outcome === "match" && !done.advisory ? <IconCheck size={18} /> : <IconCross size={18} />}
            {done.outcome === "match" && !done.advisory ? "Use this result" : "Record result"}
          </button>
        </div>
      )}
    </div>
  );
}

export function FaceCheck(props: { patientId: string; mode: FaceMode; onResult: (out: FaceCheckOutput | null) => void }) {
  return props.mode === "card" ? <CardPhotoCheck patientId={props.patientId} onResult={props.onResult} /> : <LiveFaceCheck {...props} />;
}

function LiveFaceCheck({
  patientId,
  mode,
  onResult,
}: {
  patientId: string;
  mode: FaceMode;
  onResult: (out: FaceCheckOutput | null) => void;
}) {
  const id = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<CamState>({ kind: "idle" });
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });

  function stop() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  async function start() {
    setCam({ kind: "starting" });
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("no media", window.isSecureContext ? "NotFoundError" : "SecurityError");
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: mode === "card" ? "environment" : "user" },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setCam({ kind: "live" });
    } catch (e) {
      setCam({ kind: "error", message: cameraError(e) });
    }
  }

  useEffect(() => stop, []);

  useEffect(() => {
    if (phase.kind === "done" || phase.kind === "error") resultRef.current?.focus();
  }, [phase.kind]);

  function grab(): string | null {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return null;
    const c = document.createElement("canvas");
    const scale = Math.min(1, 640 / v.videoWidth);
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const url = c.toDataURL("image/jpeg", 0.85);
    c.width = 0;
    return url.slice(url.indexOf(",") + 1);
  }

  async function capture() {
    setPhase({ kind: "checking" });
    const shots: string[] = [];
    const count = mode === "card" ? 1 : FRAMES;
    for (let i = 0; i < count; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, FRAME_GAP_MS));
      const f = grab();
      if (f) shots.push(f);
    }
    if (shots.length === 0) {
      setPhase({ kind: "error", message: "No picture was taken. Check the camera and try again." });
      return;
    }
    const res = await api<FaceCheckOutput>(`/api/patients/${patientId}/${mode === "card" ? "id-face" : "face-verify"}`, {
      body: mode === "card" ? { image: shots[0] } : { frames: shots },
    });
    shots.length = 0;
    if (!res.ok) {
      setPhase({ kind: "error", message: res.message });
      return;
    }
    setPhase({ kind: "done", out: res.data });
    if (res.data.outcome !== "inconclusive") stop();
  }

  const done = phase.kind === "done" ? phase.out : null;
  const text = done ? resultText(done, mode) : null;
  const camLive = cam.kind === "live" && streamRef.current !== null;

  return (
    <div className="flex flex-col gap-3" aria-labelledby={`${id}-t`}>
      <p id={`${id}-t`} className="sr-only">
        {mode === "card" ? "ID card photo check" : "Face check"}
      </p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="relative aspect-[4/3] w-full min-w-0 max-w-[22rem] flex-none overflow-hidden rounded-xl border border-line bg-surface-2">
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label={mode === "card" ? "Camera preview of the ID card" : "Camera preview of the patient"}
            className={`block h-full w-full max-w-full object-cover ${mode === "live" ? "-scale-x-100" : ""} ${camLive ? "" : "hidden"}`}
          />
          {!camLive &&
            (done && done.outcome !== "inconclusive" ? (
              <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-sm text-muted">
                <IconCheck size={32} className="text-success" />
                Captured, compared, deleted
              </span>
            ) : (
              <span className="absolute inset-0 grid place-items-center text-muted" aria-hidden="true">
                <IconCamera size={36} />
              </span>
            ))}
        </div>
        <div className="min-w-0 text-[0.9375rem]">
          <p className="font-semibold">
            {mode === "card" ? "Hold the ID card flat, photo side up, filling most of the view." : "Ask the patient to look at the camera, in good light, with nothing covering the face."}
          </p>
          <p className="mt-1 text-muted">The picture is compared on this hospital&apos;s server and then deleted.</p>
          {mode === "live" && <p className="mt-1 font-semibold text-warn-text">No liveness check: watch the patient while capturing.</p>}
        </div>
      </div>

      {cam.kind === "error" && (
        <Banner tone="warn" title="Camera not available">
          {cam.message}
        </Banner>
      )}

      {(phase.kind === "done" || phase.kind === "error") && (
        <div ref={resultRef} tabIndex={-1} role="status" aria-live="polite" data-testid={`face-result-${mode}`} data-outcome={done?.outcome ?? "error"} data-advisory={done?.advisory ? "true" : "false"}>
          {text ? (
            <Banner tone={text.tone} title={text.title}>
              {text.body}
            </Banner>
          ) : (
            <Banner tone="danger" title="The check could not be done">
              {phase.kind === "error" ? phase.message : ""}
            </Banner>
          )}
        </div>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {cam.kind !== "live" && phase.kind !== "done" && (
          <button type="button" className="btn btn-secondary" onClick={() => void start()} disabled={cam.kind === "starting"}>
            <IconCamera size={18} />
            {cam.kind === "starting" ? "Starting camera" : "Start camera"}
          </button>
        )}
        {cam.kind === "live" && (phase.kind !== "done" || done?.outcome === "inconclusive") && (
          <button type="button" className="btn btn-primary" onClick={() => void capture()} disabled={phase.kind === "checking"}>
            <IconCamera size={18} />
            {phase.kind === "checking" ? "Checking" : done ? "Try again" : mode === "card" ? "Capture ID photo" : "Capture face"}
          </button>
        )}
        {done && done.outcome === "no_match" && !done.advisory && (
          <>
            <button type="button" className="btn btn-secondary sm:ml-auto" onClick={() => { stop(); onResult(done); }}>
              <IconCross size={18} />
              Record result
            </button>
            <button type="button" className="btn btn-primary" onClick={() => { stop(); onResult(done); }}>
              Try another identifier
            </button>
          </>
        )}
        {done && done.outcome !== "inconclusive" && !(done.outcome === "no_match" && !done.advisory) && (
          <button
            type="button"
            className="btn btn-primary sm:ml-auto"
            onClick={() => {
              stop();
              onResult(done);
            }}
          >
            {done.outcome === "match" && !done.advisory ? <IconCheck size={18} /> : null}
            {mode === "card" ? "Use this result" : "Record result"}
          </button>
        )}
      </div>
    </div>
  );
}
