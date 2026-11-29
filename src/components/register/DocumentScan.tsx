"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Worker as OcrWorker } from "tesseract.js";
import { IconAlertTriangle, IconBaby, IconCamera, IconCheck, IconClose, IconFile, IconShield, IconUser, IconUsers } from "@/components/icons";
import { CaptureSource, type CaptureError } from "@/components/ui/CaptureSource";
import type { DocType, ScannedField, ScanResult } from "@/lib/docscan/extract";
import { mergeSides, type SideConflict } from "@/lib/docscan/merge";
import { enhance, HAS_MRZ, MRZ_SCALE, MRZ_SHARE, MRZ_WHITELIST, readDocument, type Images } from "@/lib/docscan/pipeline";

type IconCmp = (p: { size?: number }) => React.ReactElement;
type Tile = Exclude<DocType, "national_id_front">;
type Side = "back" | "front";

const DOCS: { type: Tile; label: string; hint: string; icon: IconCmp; aspect: number }[] = [
  { type: "national_id", label: "National ID", hint: "Back (code lines) or front, or both", icon: IconUser, aspect: 1.586 },
  { type: "passport", label: "Passport", hint: "Photo page, with the code lines", icon: IconFile, aspect: 1.42 },
  { type: "birth_certificate", label: "Birth certificate", hint: "The whole certificate", icon: IconBaby, aspect: 0.72 },
  { type: "birth_notification", label: "Birth notification", hint: "The whole notification", icon: IconBaby, aspect: 0.72 },
  { type: "refugee_card", label: "Refugee or alien card", hint: "Side with the code lines, or the front", icon: IconUsers, aspect: 1.586 },
  { type: "sha_card", label: "SHA or NHIF card", hint: "Front of the card", icon: IconShield, aspect: 1.586 },
];

const SEX_TEXT: Record<string, string> = { female: "Female", male: "Male" };
const SIDE_TEXT: Record<Side, string> = { back: "Back, with the code lines", front: "Front" };

type Step =
  | { kind: "pick" }
  | { kind: "preview"; url: string }
  | { kind: "reading"; url: string; progress: number }
  | { kind: "review"; url: string }
  | { kind: "error"; title: string; body: string };

function enhanced(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas");
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  enhance(img.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

function bottomCrop(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  const top = Math.round(src.height * (1 - MRZ_SHARE));
  const h = src.height - top;
  c.width = Math.round(src.width * MRZ_SCALE);
  c.height = Math.round(h * MRZ_SCALE);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, top, src.width, h, 0, 0, c.width, c.height);
  return c;
}

function rotate(src: HTMLCanvasElement, deg: number): HTMLCanvasElement {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const c = document.createElement("canvas");
  c.width = Math.round(src.width * cos + src.height * sin);
  c.height = Math.round(src.width * sin + src.height * cos);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(rad);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

function wipe(c: HTMLCanvasElement | null) {
  if (!c) return;
  c.width = 0;
  c.height = 0;
}

export interface DocumentScanProps {
  onUse: (fields: ScannedField[], doc: DocType, result: ScanResult) => void;
  /** Document types offered; defaults to all. */
  types?: DocType[];
  intro?: string;
  useLabel?: string;
  /** Opens straight to the picker, for use inside another step. */
  startOpen?: boolean;
  onClose?: () => void;
}

export function DocumentScan({
  onUse,
  types,
  intro = "Fill the form from an ID, passport, birth certificate or SHA card.",
  useLabel = "Use these details",
  startOpen = false,
  onClose,
}: DocumentScanProps) {
  const offered = types ? DOCS.filter((d) => types.includes(d.type)) : DOCS;
  const firstDoc = offered.length === 1 ? offered[0].type : null;
  const [open, setOpen] = useState(startOpen);
  const [doc, setDoc] = useState<Tile | null>(firstDoc);
  const [side, setSide] = useState<Side>("back");
  const [sides, setSides] = useState<Partial<Record<Side, ScanResult>>>({});
  const [single, setSingle] = useState<ScanResult | null>(null);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [cameraOn, setCameraOn] = useState(false);
  const [use, setUse] = useState<Record<string, boolean>>({});
  const [lastUsed, setLastUsed] = useState<string | null>(null);
  const imageRef = useRef<HTMLCanvasElement | null>(null);
  const workerRef = useRef<Promise<OcrWorker> | null>(null);
  const progressRef = useRef<(p: number) => void>(() => undefined);
  const headingId = useId();

  const clearImage = useCallback(() => {
    wipe(imageRef.current);
    imageRef.current = null;
  }, []);

  useEffect(
    () => () => {
      clearImage();
      void workerRef.current?.then((w) => w.terminate()).catch(() => undefined);
    },
    [clearImage],
  );

  const twoSided = doc === "national_id";
  const readAs: DocType | null = doc === "national_id" && side === "front" ? "national_id_front" : doc;
  const merged = twoSided ? mergeSides(sides.back ?? null, sides.front ?? null) : { fields: single?.fields ?? [], conflicts: [] as SideConflict[] };

  function reset() {
    clearImage();
    setStep({ kind: "pick" });
    setSides({});
    setSingle(null);
    setSide("back");
  }

  function close() {
    reset();
    setDoc(firstDoc);
    setOpen(false);
    onClose?.();
  }

  function accept(c: HTMLCanvasElement) {
    clearImage();
    imageRef.current = c;
    setStep({ kind: "preview", url: c.toDataURL("image/jpeg", 0.85) });
  }

  function onCaptureError(e: CaptureError) {
    setStep({ kind: "error", title: e.title, body: e.body });
  }

  function worker(): Promise<OcrWorker> {
    if (!workerRef.current) {
      workerRef.current = import("tesseract.js").then(({ createWorker }) =>
        createWorker("eng", 1, {
          workerPath: "/ocr/worker.min.js",
          corePath: "/ocr",
          langPath: "/ocr",
          workerBlobURL: false,
          logger: (m: { status: string; progress: number }) => {
            if (m.status === "recognizing text") progressRef.current(m.progress);
          },
        }),
      );
      workerRef.current.catch(() => {
        workerRef.current = null;
      });
    }
    return workerRef.current;
  }

  async function read() {
    const src = imageRef.current;
    if (!src || !readAs || step.kind !== "preview") return;
    const kind = readAs;
    const url = step.url;
    setStep({ kind: "reading", url, progress: 0 });
    let pass = 0;
    const passes = HAS_MRZ[kind] ? 2 : 1;
    progressRef.current = (p) => setStep((s) => (s.kind === "reading" ? { ...s, progress: Math.min(1, (pass + p) / passes) } : s));
    const made: HTMLCanvasElement[] = [];
    const images = (base: HTMLCanvasElement): Images<HTMLCanvasElement> => {
      const full = enhanced(base);
      const mrzCrop = HAS_MRZ[kind] ? bottomCrop(full) : null;
      made.push(full, ...(mrzCrop ? [mrzCrop] : []));
      return { full, mrzCrop };
    };
    try {
      const w = await worker();
      const result = await readDocument(
        {
          readText: async (img: HTMLCanvasElement) => {
            await w.setParameters({ tessedit_char_whitelist: "", tessedit_pageseg_mode: "3" as never });
            const r = await w.recognize(img, { rotateAuto: true });
            pass = 1;
            return r.data.text;
          },
          readMrz: async (img: HTMLCanvasElement) => {
            await w.setParameters({ tessedit_char_whitelist: MRZ_WHITELIST, tessedit_pageseg_mode: "6" as never });
            const r = await w.recognize(img, { rotateAuto: true });
            return r.data.text;
          },
        },
        images(src),
        kind,
        async (deg) => {
          pass = 0;
          const turned = rotate(src, deg);
          made.push(turned);
          return images(turned);
        },
      );
      const nextSides = twoSided ? { ...sides, [side]: result } : sides;
      if (twoSided) setSides(nextSides);
      else setSingle(result);
      const view = twoSided ? mergeSides(nextSides.back ?? null, nextSides.front ?? null) : { fields: result.fields };
      setUse(Object.fromEntries(view.fields.map((f) => [f.key, true])));
      setStep({ kind: "review", url });
    } catch {
      setStep({ kind: "error", title: "The document could not be read.", body: "Try again with a sharper photo, or type the details." });
    } finally {
      made.forEach(wipe);
      clearImage();
    }
  }

  function apply() {
    if (!doc) return;
    const result: ScanResult = twoSided ? { engine: sides.back ? "mrz" : "ocr", fields: merged.fields, ...(sides.back?.nationality ? { nationality: sides.back.nationality } : {}) } : single!;
    const chosen = merged.fields.filter((f) => use[f.key]);
    onUse(chosen, doc, result);
    setLastUsed(`${chosen.length} ${chosen.length === 1 ? "detail" : "details"} added from the ${DOCS.find((d) => d.type === doc)?.label ?? "document"}. Check each one against it.`);
    close();
  }

  const active = DOCS.find((d) => d.type === doc);
  const otherSide: Side = side === "back" ? "front" : "back";

  if (!open) {
    return (
      <div className="card flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2.5">
        <p className="flex min-w-0 items-center gap-2 text-[0.875rem]">
          {lastUsed ? <IconCheck size={18} className="flex-none text-success" /> : <IconCamera size={18} className="flex-none text-primary" />}
          <span className="min-w-0">{lastUsed ?? intro}</span>
        </p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)}>
          <IconCamera size={16} />
          {lastUsed ? "Scan another document" : "Scan a document"}
        </button>
      </div>
    );
  }

  const captureHint = active
    ? `Fit the ${active.label.toLowerCase()}${twoSided ? ` (${side})` : ""} inside the frame. Hold steady, avoid glare${readAs && HAS_MRZ[readAs] ? ", and keep the code lines at the bottom sharp" : ""}.`
    : "";

  return (
    <section className="card flex flex-col gap-4 p-4 md:p-5" aria-labelledby={headingId}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={headingId} className="text-lg font-bold">
            Scan a document
          </h2>
          <p className="text-[0.8125rem] text-muted">Read on this computer only. The photo is not saved or sent anywhere.</p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={close} aria-label="Close document scan">
          <IconClose size={18} />
        </button>
      </div>

      {step.kind === "pick" && (
        <fieldset className="flex flex-col gap-3">
          {!cameraOn && (
            <>
              <legend className="label">{Object.keys(sides).length ? "Scan the other side" : "Which document?"}</legend>
              {Object.keys(sides).length === 0 && (
                <div className={`grid gap-2 ${offered.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3"}`}>
                  {offered.map((d) => (
                    <label
                      key={d.type}
                      className={`flex min-h-11 cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-[var(--primary)] ${doc === d.type ? "border-primary bg-primary-tint" : "border-line hover:bg-surface-2"}`}
                    >
                      <input type="radio" name="doc-type" value={d.type} checked={doc === d.type} onChange={() => setDoc(d.type)} className="sr-only" />
                      <span className="flex items-center gap-2 font-semibold">
                        <span aria-hidden="true" className="text-primary">
                          <d.icon size={20} />
                        </span>
                        {d.label}
                      </span>
                      <span className="text-[0.75rem] text-muted">{d.hint}</span>
                    </label>
                  ))}
                </div>
              )}
              {twoSided && (
                <div role="radiogroup" aria-label="Side of the card" className="flex flex-wrap gap-2">
                  {(["back", "front"] as Side[]).map((sd) => (
                    <label
                      key={sd}
                      className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-[var(--primary)] ${side === sd ? "border-primary bg-primary-tint text-primary" : "border-line"} ${sides[sd] ? "opacity-60" : ""}`}
                    >
                      <input type="radio" name="id-side" className="sr-only" checked={side === sd} onChange={() => setSide(sd)} disabled={!!sides[sd]} />
                      {SIDE_TEXT[sd]}
                      {sides[sd] && <IconCheck size={16} />}
                    </label>
                  ))}
                </div>
              )}
            </>
          )}
          <CaptureSource
            aspect={active?.aspect ?? 1.586}
            hint={captureHint}
            disabled={!doc}
            uploadLabel="Upload a photo of the document"
            minSide={1400}
            onCameraChange={setCameraOn}
            onCapture={accept}
            onError={onCaptureError}
          />
        </fieldset>
      )}

      {(step.kind === "preview" || step.kind === "reading") && (
        <div className="flex flex-col gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={step.url} alt={`Photo of the ${active?.label.toLowerCase() ?? "document"}`} className="max-h-80 w-full rounded-xl border border-line bg-surface-2 object-contain" />
          {step.kind === "reading" ? (
            <div role="status" aria-live="polite" className="flex flex-col gap-1.5">
              <p className="text-sm font-medium">Reading the document</p>
              <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="Reading progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(step.progress * 100)}>
                <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(step.progress * 100)}%` }} />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="button" className="btn btn-primary" onClick={() => void read()}>
                <IconCheck size={18} />
                Read this document
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  clearImage();
                  setStep({ kind: "pick" });
                }}
              >
                Retake
              </button>
            </div>
          )}
        </div>
      )}

      {step.kind === "review" && (
        <div className="flex flex-col gap-3">
          {merged.fields.length === 0 && merged.conflicts.length === 0 ? (
            <div role="alert" className="flex gap-3 rounded-lg border border-warn-edge bg-warn-bg px-4 py-3 text-warn-text">
              <IconAlertTriangle size={20} />
              <div>
                <p className="font-semibold">No details could be read.</p>
                <p className="text-[0.9375rem]">Retake the photo closer, flat and in good light, or type the details.</p>
              </div>
            </div>
          ) : (
            <>
              <p className="text-[0.9375rem]">
                {twoSided
                  ? `Read from the ${[sides.back ? "back (code lines)" : null, sides.front ? "front" : null].filter(Boolean).join(" and the ")}.`
                  : single?.engine === "mrz"
                    ? "Read from the code lines."
                    : "Read from the printed text."}{" "}
                Check every value against the document before you use it.
              </p>
              {merged.conflicts.length > 0 && (
                <div role="alert" className="rounded-lg border border-danger/40 bg-danger-bg px-4 py-3 text-danger-text">
                  <p className="font-semibold">The two sides disagree. These fields are not filled:</p>
                  <ul className="mt-1.5 flex flex-col gap-1 text-[0.9375rem]" aria-label="Fields where the sides disagree">
                    {merged.conflicts.map((c) => (
                      <li key={c.key}>
                        <span className="font-semibold">{c.label}:</span> back says <span className="tabular">{c.key === "sex" ? SEX_TEXT[c.back] : c.back}</span>, front says{" "}
                        <span className="tabular">{c.key === "sex" ? SEX_TEXT[c.front] : c.front}</span>. Type it from the card.
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Details read from the document">
                {merged.fields.map((f) => (
                  <li key={f.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-surface-2 px-3 py-2">
                    <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                      <input type="checkbox" className="size-5 flex-none accent-[var(--primary)]" checked={!!use[f.key]} onChange={(e) => setUse((u) => ({ ...u, [f.key]: e.target.checked }))} />
                      <span className="min-w-0">
                        <span className="block text-[0.75rem] text-muted">{f.label}</span>
                        <span className="block break-words font-semibold" data-field={f.key}>
                          {f.key === "sex" ? SEX_TEXT[f.value] : f.value}
                        </span>
                      </span>
                    </label>
                    {f.verified ? <span className="pill pill-success">Verified by check digit</span> : <span className="pill pill-warn">Check this field</span>}
                  </li>
                ))}
              </ul>
              {(doc === "refugee_card" || (doc === "passport" && single?.nationality && single.nationality !== "KEN")) && (
                <p className="text-[0.8125rem] text-muted">The document number goes in the ID field and &quot;No Kenyan documents&quot; is ticked.</p>
              )}
              {doc === "birth_notification" && <p className="text-[0.8125rem] text-muted">The notification number is shown for checking only: it is not the birth certificate number.</p>}
              {doc === "passport" && single?.nationality === "KEN" && <p className="text-[0.8125rem] text-muted">Kenyan passport: the passport number is shown for checking only. Add the national ID if the patient has it.</p>}
            </>
          )}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {merged.fields.length > 0 && (
              <button type="button" className="btn btn-primary" onClick={apply} disabled={!Object.values(use).some(Boolean)}>
                <IconCheck size={18} />
                {useLabel}
              </button>
            )}
            {twoSided && !sides[otherSide] && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSide(otherSide);
                  setStep({ kind: "pick" });
                }}
              >
                <IconCamera size={18} />
                Scan the {otherSide} too
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Start again
            </button>
          </div>
        </div>
      )}

      {step.kind === "error" && (
        <div className="flex flex-col gap-3">
          <div role="alert" className="flex gap-3 rounded-lg border border-warn-edge bg-warn-bg px-4 py-3 text-warn-text">
            <IconAlertTriangle size={20} />
            <div>
              <p className="font-semibold">{step.title}</p>
              <p className="text-[0.9375rem]">{step.body}</p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-secondary self-start"
            onClick={() => {
              clearImage();
              setStep({ kind: "pick" });
            }}
          >
            Try again
          </button>
        </div>
      )}
    </section>
  );
}
