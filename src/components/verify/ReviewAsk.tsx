"use client";

import { useState } from "react";
import { api } from "@/components/api";
import { Banner } from "@/components/ui/Banner";
import { METHOD_SHORT } from "@/components/patient/flags";
import type { IdMethod } from "@/lib/contracts";

type Review =
  | { available: false; reason: string }
  | { available: true; advice: "sufficient" | "one_more_check" | "stop_and_escalate"; reasons: string[]; nextCheck: IdMethod | null };

const TITLE = { sufficient: "Looks sufficient", one_more_check: "Consider one more check", stop_and_escalate: "Stop and escalate" } as const;
const TONE = { sufficient: "success", one_more_check: "warn", stop_and_escalate: "danger" } as const;

/** Advisory second opinion on a finished check. Only check facts are sent: no names, numbers or pictures. */
export function ReviewAsk({ patientId, verificationId }: { patientId: string; verificationId: string }) {
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "done"; r: Review } | { kind: "error"; message: string }>({ kind: "idle" });
  if (state.kind === "done" && !state.r.available && state.r.reason === "disabled") return null;
  async function ask() {
    setState({ kind: "busy" });
    const res = await api<Review>(`/api/patients/${patientId}/verifications/${verificationId}/review`, { method: "POST", body: {} });
    setState(res.ok ? { kind: "done", r: res.data } : { kind: "error", message: res.message });
  }
  return (
    <div className="w-full" aria-live="polite">
      {state.kind !== "done" && (
        <button type="button" className="btn btn-secondary" onClick={() => void ask()} disabled={state.kind === "busy"}>
          {state.kind === "busy" ? "Asking" : "Ask Claude: is this enough?"}
        </button>
      )}
      {state.kind === "error" && <p className="field-error mt-2">{state.message}</p>}
      {state.kind === "done" &&
        (state.r.available ? (
          <Banner tone={TONE[state.r.advice]} title={`${TITLE[state.r.advice]} (advice only)`}>
            <ul className="list-disc pl-5">
              {state.r.reasons.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            {state.r.nextCheck && <p className="mt-1">Suggested next check: {METHOD_SHORT[state.r.nextCheck]}.</p>}
            <p className="mt-1 text-sm">You decide. Hospital policy always applies.</p>
          </Banner>
        ) : (
          <p className="text-sm text-muted">The second opinion is not available right now.</p>
        ))}
    </div>
  );
}
