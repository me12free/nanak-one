"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { VisitPassScanOutput, WristbandScanOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { IconCamera, IconKeyboard, IconStop, IconAlertTriangle } from "@/components/icons";

type ScanState =
  | { kind: "idle" }
  | { kind: "camera" }
  | { kind: "resolving" }
  | { kind: "error"; tone: "danger" | "warn"; title: string; body: string };

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** A digital visit pass (from the pass QR, or typed from the SMS link): finds the visit like a wristband. */
export function visitPassFrom(raw: string): string | null {
  const m = /(NO1V\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16})(?:[/?#\s]|$)/.exec(raw.trim());
  return m ? m[1] : null;
}

export function tokenFrom(raw: string): string | null {
  const s = raw.trim();
  const m = /\/w\/([A-Za-z0-9_-]{16,64})(?:[/?#]|$)/.exec(s);
  if (m) return m[1];
  return TOKEN_RE.test(s) ? s : null;
}

interface Detector {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opts: { formats: string[] }) => Detector;
  }
}

export function WristbandScanner({ onPatient, autoFocus = true, compact = false }: { onPatient: (patientId: string) => void; autoFocus?: boolean; compact?: boolean }) {
  const [state, setState] = useState<ScanState>({ kind: "idle" });
  const [code, setCode] = useState("");
  const inputId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const busy = useRef(false);

  const stopCamera = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const resolve = useCallback(
    async (raw: string) => {
      if (busy.current) return;
      const pass = visitPassFrom(raw);
      if (pass) {
        busy.current = true;
        stopCamera();
        setState({ kind: "resolving" });
        const r = await api<VisitPassScanOutput>(`/api/visit-passes/${encodeURIComponent(pass)}`);
        busy.current = false;
        if (r.ok) onPatient(r.data.patientId);
        else setState({ kind: "error", tone: "warn", title: "This visit pass is not valid today.", body: "Find the patient by name or MRN instead." });
        return;
      }
      const token = tokenFrom(raw);
      if (!token) {
        setState({ kind: "error", tone: "warn", title: "This code is not a wristband or visit pass.", body: "Scan the code on the patient's wristband or visit pass." });
        return;
      }
      busy.current = true;
      stopCamera();
      setState({ kind: "resolving" });
      const res = await api<WristbandScanOutput>(`/api/wristbands/${encodeURIComponent(token)}`);
      busy.current = false;
      if (res.ok) {
        onPatient(res.data.patientId);
        return;
      }
      if (res.status === 410) {
        setState({
          kind: "error",
          tone: "danger",
          title: "This wristband has been replaced.",
          body: "It no longer points to a patient. Do not use it. Check the patient's identity and print a new wristband.",
        });
      } else if (res.status === 404) {
        setState({ kind: "error", tone: "danger", title: "No patient found for this wristband.", body: "Find the patient by name or MRN instead." });
      } else if (res.status === 403) {
        setState({ kind: "error", tone: "danger", title: "Your role cannot look up patients.", body: "Ask a nurse or the records office." });
      } else {
        setState({ kind: "error", tone: "warn", title: "Could not look up the wristband.", body: res.message });
      }
    },
    [onPatient, stopCamera],
  );

  async function startCamera() {
    setState({ kind: "camera" });
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    } catch {
      setState({ kind: "error", tone: "warn", title: "The camera is not available.", body: "Allow camera access, or use a USB scanner or type the code below." });
      return;
    }
    const video = videoRef.current;
    if (!video) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    let stopped = false;
    const stopStream = () => {
      stopped = true;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    };

    if (window.BarcodeDetector) {
      const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
      stopRef.current = stopStream;
      const tick = async () => {
        if (stopped) return;
        try {
          const found = await detector.detect(video);
          if (found[0]?.rawValue) {
            void resolve(found[0].rawValue);
            return;
          }
        } catch {
          /* frame not ready */
        }
        setTimeout(tick, 200);
      };
      void tick();
      return;
    }

    const { BrowserQRCodeReader } = await import("@zxing/browser");
    const reader = new BrowserQRCodeReader();
    const controls = await reader.decodeFromVideoElement(video, (result) => {
      if (result && !stopped) void resolve(result.getText());
    });
    stopRef.current = () => {
      controls.stop();
      stopStream();
    };
  }

  return (
    <div className="flex flex-col gap-4">
      <div className={`overflow-hidden rounded-xl border border-line bg-surface-2 ${state.kind === "camera" ? "" : "hidden"}`}>
        <video ref={videoRef} muted playsInline className="aspect-[4/3] w-full bg-black object-cover" aria-label="Camera view" />
        <div className="flex items-center justify-between gap-2 p-3">
          <p className="text-sm text-muted" role="status">
            Point the camera at the wristband code.
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              stopCamera();
              setState({ kind: "idle" });
            }}
          >
            Stop camera
          </button>
        </div>
      </div>

      {state.kind !== "camera" && (
        <button type="button" className={`btn btn-primary ${compact ? "" : "min-h-14 text-base"}`} onClick={() => void startCamera()}>
          <IconCamera size={22} />
          Scan with camera
        </button>
      )}

      <form
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          void resolve(code);
        }}
        className="flex flex-col gap-2"
      >
        <label htmlFor={inputId} className="label mb-0 flex items-center gap-2">
          <IconKeyboard size={18} className="text-muted" />
          USB scanner, or a typed wristband or visit pass code
        </label>
        <div className="flex gap-2">
          <input
            id={inputId}
            className="input min-w-0 flex-1 font-mono"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus={autoFocus}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Click here, then scan"
          />
          <button type="submit" className="btn btn-secondary" disabled={!code.trim() || state.kind === "resolving"}>
            Find
          </button>
        </div>
      </form>

      {state.kind === "resolving" && (
        <p role="status" className="text-[0.9375rem] text-muted">
          Looking up the wristband
        </p>
      )}
      {state.kind === "error" && (
        <div role="alert" className={`flex gap-3 rounded-lg border px-4 py-3 ${state.tone === "danger" ? "border-danger bg-danger-bg text-danger-text" : "border-warn-edge bg-warn-bg text-warn-text"}`}>
          {state.tone === "danger" ? <IconStop size={22} className="flex-none" /> : <IconAlertTriangle size={22} className="flex-none" />}
          <div>
            <p className="font-semibold">{state.title}</p>
            <p className="text-[0.9375rem]">{state.body}</p>
          </div>
        </div>
      )}
      <p className="text-sm text-muted">The wristband only finds the record. You will check the patient&apos;s identity next.</p>
    </div>
  );
}
