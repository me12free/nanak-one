"use client";

import { useId, useState } from "react";
import type { ImportResult } from "@/lib/contracts";
import { api } from "@/components/api";
import { Banner } from "@/components/ui/Banner";
import { IconClose, IconFile, IconList, IconUpload } from "@/components/icons";

const FORMATS = [
  { value: "json", label: "JSON", hint: "Standard format", icon: IconFile },
  { value: "csv", label: "CSV export", hint: "Lab or pharmacy system", icon: IconList },
] as const;

export function ImportForm() {
  const [adapter, setAdapter] = useState<"json" | "csv">("json");
  const [payload, setPayload] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [mapping, setMapping] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const id = useId();

  async function take(f: File | undefined) {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setError("The file is larger than 5 MB.");
      return;
    }
    setError(null);
    setResult(null);
    setFileName(f.name);
    setPayload(await f.text());
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    let map: Record<string, string> | undefined;
    if (adapter === "csv" && mapping.trim()) {
      try {
        map = JSON.parse(mapping) as Record<string, string>;
      } catch {
        setError("The column mapping must be JSON, for example {\"patient_name\": \"rawName\"}.");
        return;
      }
    }
    setBusy(true);
    const res = await api<ImportResult>("/api/import", { body: { adapter, payload, ...(map ? { mapping: map } : {}) } });
    setBusy(false);
    if (res.ok) setResult(res.data);
    else setError(res.status === 413 ? "The file is larger than 5 MB." : res.message);
  }

  return (
    <form method="post" onSubmit={submit} className="card flex flex-col gap-4 p-4 md:p-5" aria-labelledby={`${id}-h`}>
      <div>
        <h2 id={`${id}-h`} className="text-lg font-bold">
          Upload an export
        </h2>
        <p className="text-[0.8125rem] text-muted">Approved exports only, up to 5 MB. The file goes only to this hospital&apos;s server.</p>
      </div>
      <fieldset>
        <legend className="label">Which format?</legend>
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          {FORMATS.map((f) => (
            <label
              key={f.value}
              className={`flex min-h-11 cursor-pointer flex-col gap-1 rounded-xl border p-3 text-sm transition-colors focus-within:ring-2 focus-within:ring-[var(--primary)] ${adapter === f.value ? "border-primary bg-primary-tint" : "border-line hover:bg-surface-2"}`}
            >
              <input type="radio" name="adapter" value={f.value} checked={adapter === f.value} onChange={() => setAdapter(f.value)} className="sr-only" />
              <span className="flex items-center gap-2 font-semibold">
                <span aria-hidden="true" className="text-primary">
                  <f.icon size={20} />
                </span>
                {f.label}
              </span>
              <span className="text-[0.75rem] text-muted">{f.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div
        className={`flex flex-col items-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${dragOver ? "border-primary bg-primary-tint" : "border-line-strong bg-surface-2"}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void take(e.dataTransfer.files?.[0]);
        }}
      >
        <span aria-hidden="true" className="grid size-11 place-items-center rounded-full bg-surface text-primary">
          <IconUpload size={22} />
        </span>
        {fileName ? (
          <p className="flex items-center gap-2 font-semibold">
            {fileName}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Remove the chosen file"
              onClick={() => {
                setFileName(null);
                setPayload("");
              }}
            >
              <IconClose size={16} />
            </button>
          </p>
        ) : (
          <p className="text-[0.9375rem] text-muted">Drop the {adapter === "json" ? "JSON" : "CSV"} file here, or</p>
        )}
        <label htmlFor={`${id}-f`} className="btn btn-secondary cursor-pointer focus-within:ring-2">
          <IconUpload size={18} />
          {fileName ? "Choose a different file" : "Choose a file"}
        </label>
        <input
          id={`${id}-f`}
          type="file"
          accept={adapter === "json" ? ".json,application/json" : ".csv,text/csv"}
          className="sr-only"
          onChange={(e) => {
            void take(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {adapter === "csv" && (
        <div>
          <label htmlFor={`${id}-m`} className="label">
            Column mapping (optional, JSON)
          </label>
          <textarea id={`${id}-m`} className="textarea font-mono text-sm" value={mapping} onChange={(e) => setMapping(e.target.value)} />
        </div>
      )}
      <button type="submit" className="btn btn-primary w-fit" disabled={!payload || busy}>
        {busy ? "Importing" : "Import records"}
      </button>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      {result && (
        <Banner tone={result.rejected.length ? "warn" : "success"} role="status" title={`${result.inserted} new records imported.`}>
          <p className="tabular">
            Received {result.received}. Already present {result.duplicates}. Rejected {result.rejected.length}. New link suggestions for review: {result.matchingCreated}.
          </p>
          {result.rejected.length > 0 && (
            <ul className="mt-2 max-h-40 overflow-y-auto text-sm">
              {result.rejected.slice(0, 50).map((r) => (
                <li key={r.line}>
                  Line {r.line}: {r.error}
                </li>
              ))}
            </ul>
          )}
        </Banner>
      )}
    </form>
  );
}
