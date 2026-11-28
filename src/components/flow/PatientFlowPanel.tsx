"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/api";
import { MovedBadge } from "./MovedBadge";

interface Move {
  fromWard: string;
  fromBed: string;
  toWard: string;
  toBed: string;
  movedAt: string;
  reason: string;
  handover: { fromWard: string; source: "ai" | "structured"; lines: { section: string; text: string; cites: string[] }[]; facts: { id: string; text: string }[] } | null;
}
interface FreeBeds {
  ward: { id: string; code: string; name: string };
  freeBeds: string[];
}
interface Draft {
  source: "ai" | "structured";
  clinician: { section: string; text: string; cites: string[] }[];
  patientEnglish: string[];
  patientKiswahili: string[];
}

const SECTION: Record<string, string> = {
  who: "Patient",
  why: "Why admitted",
  medicines: "Current medicines",
  pending: "Pending orders and results",
  identity: "Identity cautions",
  flags: "Open flags",
  followup: "Follow-up",
};

function Lines({ lines }: { lines: { section: string; text: string; cites: string[] }[] }) {
  return (
    <ul className="mt-2 flex flex-col gap-1.5 text-sm">
      {lines.map((l, i) => (
        <li key={i} className={l.section === "identity" ? "font-semibold text-warn-text" : ""}>
          <span className="text-muted">{SECTION[l.section] ?? l.section}: </span>
          {l.text} <span className="tabular text-xs text-subtle">[{l.cites.join(", ")}]</span>
        </li>
      ))}
    </ul>
  );
}

export function PatientFlowPanel(props: {
  patientId: string;
  admission: { admissionId: string; wardId: string; wardName: string; bedLabel: string } | null;
  move: Move | null;
  canTransfer: boolean;
  canDischarge: boolean;
  aiEnabled: boolean;
  servicePoints: { code: string; name: string }[];
}) {
  const { admission, move } = props;
  const router = useRouter();
  const moveRef = useRef<HTMLDialogElement>(null);
  const disRef = useRef<HTMLDialogElement>(null);
  const ids = useId();
  const [beds, setBeds] = useState<FreeBeds[]>([]);
  const [ward, setWard] = useState("");
  const [bed, setBed] = useState("");
  const [reason, setReason] = useState("");
  const [useAi, setUseAi] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [follow, setFollow] = useState(true);
  const [fDate, setFDate] = useState(() => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10));
  const [fPoint, setFPoint] = useState(props.servicePoints[0]?.code ?? "");
  const [fReason, setFReason] = useState("Review after discharge");
  const [draft, setDraft] = useState<Draft | null>(null);

  useEffect(() => {
    if (!ward || !admission) return setWarnings([]);
    const ctrl = new AbortController();
    void api<{ warnings: { message: string }[] }>(`/api/admissions/${admission.admissionId}/transfer-preview?toWardId=${ward}`, { signal: ctrl.signal })
      .then((r) => setWarnings(r.ok ? r.data.warnings.map((w) => w.message) : []))
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [ward, admission]);

  async function openMove() {
    setError(null);
    const r = await api<FreeBeds[]>("/api/beds");
    if (r.ok) setBeds(r.data);
    moveRef.current?.showModal();
  }

  async function doMove(e: React.FormEvent) {
    e.preventDefault();
    if (!admission) return;
    setBusy(true);
    setError(null);
    const r = await api(`/api/admissions/${admission.admissionId}/transfer`, { body: { toWardId: ward, toBedLabel: bed, reason, aiHandover: useAi } });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 428) return window.location.assign(`/patients/${props.patientId}/verify?context=chart_open&entry=search&next=${encodeURIComponent(`/patients/${props.patientId}`)}`);
      return setError(r.message);
    }
    moveRef.current?.close();
    router.refresh();
  }

  async function doDischarge(e: React.FormEvent) {
    e.preventDefault();
    if (!admission) return;
    setBusy(true);
    setError(null);
    const r = await api<{ summary: Draft }>(`/api/admissions/${admission.admissionId}/discharge`, {
      body: { followUp: follow ? { date: fDate, servicePoint: fPoint, reason: fReason } : undefined, aiSummary: useAi },
    });
    setBusy(false);
    if (!r.ok) {
      if (r.status === 428) return window.location.assign(`/patients/${props.patientId}/verify?context=chart_open&entry=search&next=${encodeURIComponent(`/patients/${props.patientId}`)}`);
      return setError(r.message);
    }
    setDraft(r.data.summary);
  }

  const toWard = beds.find((b) => b.ward.id === ward);
  if (!admission && !draft) return null;

  return (
    <section aria-label="Bed and stay" className="card flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        {admission && (
          <span className="text-sm">
            <span className="text-muted">Now in </span>
            <span className="font-semibold">
              bed {admission.bedLabel}, {admission.wardName}
            </span>
          </span>
        )}
        {move && <MovedBadge move={move} />}
        <span className="ml-auto flex gap-2">
          {admission && props.canTransfer && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void openMove()}>
              Move bed or ward
            </button>
          )}
          {admission && props.canDischarge && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setError(null); disRef.current?.showModal(); }}>
              Discharge
            </button>
          )}
        </span>
      </div>

      {move?.handover && (
        <div className="rounded-md border border-line bg-surface-2 p-3" data-testid="handover-note">
          <h3 className="text-sm font-bold">Handover from {move.handover.fromWard}</h3>
          <p className="text-xs text-muted">{move.handover.source === "ai" ? "Drafted by Claude from the record. Each line cites its source fact." : "Built directly from the record."} Reason for move: {move.reason}</p>
          <Lines lines={move.handover.lines} />
        </div>
      )}

      <dialog ref={moveRef} aria-labelledby={`${ids}-mt`} className="w-[min(32rem,94vw)] rounded-lg border border-line bg-surface p-5 shadow-e2 backdrop:bg-black/40">
        <form onSubmit={(e) => void doMove(e)} className="flex flex-col gap-3">
          <h2 id={`${ids}-mt`} className="font-heading text-lg font-bold">Move bed or ward</h2>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Ward
            <select className="input" required value={ward} onChange={(e) => { setWard(e.target.value); setBed(""); }}>
              <option value="">Choose a ward</option>
              {beds.map((b) => (
                <option key={b.ward.id} value={b.ward.id}>
                  {b.ward.name} ({b.freeBeds.length} free)
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Bed (free beds only)
            <select className="input" required value={bed} onChange={(e) => setBed(e.target.value)} disabled={!toWard}>
              <option value="">Choose a bed</option>
              {toWard?.freeBeds.map((b) => (
                <option key={b} value={b}>
                  Bed {b}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Reason
            <input className="input" required minLength={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          {props.aiEnabled && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> Draft the handover note with Claude
            </label>
          )}
          {warnings.map((w) => (
            <p key={w} role="alert" className="rounded-md border border-alert-edge/60 bg-alert-bg p-2 text-sm font-semibold text-alert-text">
              {w}
            </p>
          ))}
          {toWard && bed && (
            <p className="rounded-md bg-surface-2 p-2 text-sm" data-testid="move-summary">
              Bed {admission?.bedLabel} on {admission?.wardName} becomes free. The patient moves to bed {bed} on {toWard.ward.name}. A handover note goes to the receiving ward, and staff see a check-two-identifiers reminder for 24 hours.
            </p>
          )}
          {error && <p role="alert" className="text-sm text-alert-text">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => moveRef.current?.close()}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !ward || !bed}>Move patient</button>
          </div>
        </form>
      </dialog>

      <dialog ref={disRef} aria-labelledby={`${ids}-dt`} className="w-[min(36rem,94vw)] rounded-lg border border-line bg-surface p-5 shadow-e2 backdrop:bg-black/40">
        {draft ? (
          <div className="flex flex-col gap-3" data-testid="discharge-draft">
            <h2 id={`${ids}-dt`} className="font-heading text-lg font-bold">Discharge summary draft</h2>
            <p className="text-xs text-muted">{draft.source === "ai" ? "Drafted by Claude. Review before use." : "Built directly from the record. Review before use."}</p>
            <Lines lines={draft.clinician} />
            {draft.patientEnglish.length > 0 && (
              <div>
                <h3 className="text-sm font-bold">For the patient (English)</h3>
                <p className="text-sm">{draft.patientEnglish.join(" ")}</p>
                <h3 className="mt-2 text-sm font-bold" lang="sw">Kwa mgonjwa (Kiswahili)</h3>
                <p className="text-sm" lang="sw">{draft.patientKiswahili.join(" ")}</p>
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" className="btn btn-primary" onClick={() => { disRef.current?.close(); router.refresh(); }}>Done</button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void doDischarge(e)} className="flex flex-col gap-3">
            <h2 id={`${ids}-dt`} className="font-heading text-lg font-bold">Discharge</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Book a follow-up
            </label>
            {follow && (
              <>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Date
                  <input type="date" className="input" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Clinic
                  <select className="input" required value={fPoint} onChange={(e) => setFPoint(e.target.value)}>
                    {props.servicePoints.map((p) => (
                      <option key={p.code} value={p.code}>{p.name}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium">
                  Reason
                  <input className="input" required maxLength={500} value={fReason} onChange={(e) => setFReason(e.target.value)} />
                </label>
              </>
            )}
            {props.aiEnabled && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> Draft the discharge summary with Claude (English and Kiswahili)
              </label>
            )}
            <p className="text-sm text-muted">Bed {admission?.bedLabel} on {admission?.wardName} becomes free.</p>
            {error && <p role="alert" className="text-sm text-alert-text">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn btn-ghost" onClick={() => disRef.current?.close()}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>Discharge patient</button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}
