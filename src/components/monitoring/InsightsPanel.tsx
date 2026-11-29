"use client";

import { useState } from "react";

interface Line {
  text: string;
  citations: string[];
}
interface Insights {
  headline: string;
  findings: Line[];
  actions: Line[];
  model: string;
  generatedAt: string;
  dropped: number;
}
type Result = { ok: true; insights: Insights } | { ok: false; reason: string };

const REASON: Record<string, string> = {
  disabled: "Claude is switched off on this server. The rule-based actions above are the summary.",
  rate_limited: "Too many requests in the last hour. Try again later.",
  timeout: "Claude did not answer in time. The rule-based actions above still apply.",
  validation_failed: "Claude's answer did not match the numbers on this page, so it was not shown.",
  refused: "Claude declined this request. The rule-based actions above still apply.",
  error: "Claude is not reachable from this server. The rule-based actions above still apply.",
};

export function InsightsPanel({
  filters,
  aiEnabled,
  labels,
}: {
  filters: Record<string, string>;
  aiEnabled: boolean;
  labels: Record<string, string>;
}) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [res, setRes] = useState<Result | null>(null);
  const ask = async () => {
    setState("busy");
    try {
      const r = await fetch("/api/monitoring/insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters }),
      });
      const body = (await r.json()) as Result | { error: { message: string } };
      setRes("ok" in body ? body : { ok: false, reason: "error" });
    } catch {
      setRes({ ok: false, reason: "error" });
    }
    setState("done");
  };
  const cite = (ids: string[]) => (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {ids.map((id) => (
        <span key={id} className="chip text-[0.6875rem]" title={labels[id] ?? id}>
          {id}
        </span>
      ))}
    </span>
  );
  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[70ch] text-[0.875rem] text-muted">
          Optional. Sends only the aggregated numbers on this page, never names, hospital numbers or free text. Every line cites the numbers it uses,
          and lines that do not match them are dropped.
        </p>
        <button type="button" className="btn btn-primary" onClick={ask} disabled={state === "busy"} aria-describedby="ai-note">
          {state === "busy" ? "Asking Claude..." : "Ask Claude for insights"}
        </button>
      </div>
      {!aiEnabled && (
        <p id="ai-note" className="mt-2 text-[0.8125rem] text-subtle">
          Claude is not configured on this server; the rule-based &ldquo;Where to act&rdquo; panel is used instead.
        </p>
      )}
      <div aria-live="polite" className="mt-3">
        {res && !res.ok && <p className="rounded-md bg-surface-2 p-3 text-[0.875rem]">{REASON[res.reason] ?? REASON.error}</p>}
        {res && res.ok && (
          <div className="flex flex-col gap-3">
            <p className="pill pill-primary w-fit">AI-assisted draft: review before acting</p>
            {res.insights.headline && <p className="font-semibold">{res.insights.headline}</p>}
            <ul className="list-disc space-y-1.5 pl-5 text-[0.875rem]">
              {res.insights.findings.map((f, i) => (
                <li key={i}>
                  {f.text}
                  {cite(f.citations)}
                </li>
              ))}
            </ul>
            {res.insights.actions.length > 0 && (
              <>
                <h3 className="text-[0.875rem] font-semibold">Suggested actions</h3>
                <ol className="list-decimal space-y-1.5 pl-5 text-[0.875rem]">
                  {res.insights.actions.map((f, i) => (
                    <li key={i}>
                      {f.text}
                      {cite(f.citations)}
                    </li>
                  ))}
                </ol>
              </>
            )}
            <p className="text-[0.75rem] text-subtle">
              Generated {new Date(res.insights.generatedAt).toLocaleString("en-GB")}. Included in the PDF export for this view.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
