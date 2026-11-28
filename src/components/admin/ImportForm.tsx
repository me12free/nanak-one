"use client";

import { useId, useState } from "react";
import type { ImportResult } from "@/lib/contracts";
import { api } from "@/components/api";
import { Banner } from "@/components/ui/Banner";
import { IconUpload } from "@/components/icons";

export function ImportForm() {
  const [adapter, setAdapter] = useState<"json" | "csv">("json");
  const [payload, setPayload] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [mapping, setMapping] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();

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
    <form method="post" onSubmit={submit} className="card flex flex-col gap-4 p-4 md:p-5">
      <fieldset>
        <legend className="label">Format</legend>
        <div className="flex gap-4">
          {(["json", "csv"] as const).map((a) => (
            <label key={a} className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="radio" name="adapter" value={a} checked={adapter === a} onChange={() => setAdapter(a)} className="size-5 accent-[var(--primary)]" />
              {a === "json" ? "JSON (standard format)" : "CSV export (lab or pharmacy)"}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`${id}-f`} className="btn btn-secondary w-fit cursor-pointer">
          <IconUpload size={18} />
          {fileName ? `Chosen: ${fileName}` : "Choose file"}
        </label>
        <input
          id={`${id}-f`}
          type="file"
          accept={adapter === "json" ? ".json,application/json" : ".csv,text/csv"}
          className="sr-only"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 5 * 1024 * 1024) {
              setError("The file is larger than 5 MB.");
              return;
            }
            setFileName(f.name);
            setPayload(await f.text());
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
