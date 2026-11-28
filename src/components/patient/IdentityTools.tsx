"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { IdFlag, IdProfileView, WristbandOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { Dialog } from "@/components/ui/Dialog";
import { FLAG_LABEL } from "./flags";
import { PatientPhoto } from "./PatientPhoto";
import { IconCamera, IconWristband } from "@/components/icons";
import { fmtDate } from "@/components/format";

const ALL_FLAGS: IdFlag[] = ["no_fingerprint", "visual_impairment", "hearing_impairment", "non_verbal", "cognitive_impairment", "unconscious_or_emergency", "no_id"];

const RELATION: Record<string, string> = { mother: "Mother", father: "Father", guardian: "Guardian", spouse: "Spouse", child: "Child", sibling: "Sibling", other: "Other" };

export function IdentityTools({
  patientId,
  profile,
  hasPhoto,
  bedLabel,
  wristbandIssuedAt,
  label,
  can,
}: {
  patientId: string;
  profile: IdProfileView;
  hasPhoto: boolean;
  bedLabel: string | null;
  wristbandIssuedAt: string | null;
  label: { name: string; dob: string; mrn: string; sexAge: string };
  can: { editProfile: boolean; capturePhoto: boolean; issueWristband: boolean };
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <FlagsCard patientId={patientId} profile={profile} canEdit={can.editProfile} />
      <section className="card p-4 md:p-5" aria-labelledby="guardians-h">
        <h2 id="guardians-h" className="text-lg font-bold">
          Guardians and next of kin
        </h2>
        {profile.guardians.length === 0 ? (
          <p className="mt-2 text-[0.9375rem] text-muted">None recorded.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line">
            {profile.guardians.map((g) => (
              <li key={g.id} className="py-2.5 text-[0.9375rem]">
                <span className="font-semibold">{g.name}</span>
                <span className="text-muted">
                  {" "}
                  | {RELATION[g.relation] ?? g.relation}
                  {g.isPrimary ? ", main contact" : ""}
                </span>
                {(g.mrnTail || g.phoneMasked) && (
                  <span className="tabular block text-sm text-muted">
                    {g.mrnTail ? `Patient here, MRN ..${g.mrnTail}` : ""}
                    {g.mrnTail && g.phoneMasked ? " | " : ""}
                    {g.phoneMasked ?? ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <PhotoCard patientId={patientId} hasPhoto={hasPhoto} bedLabel={bedLabel} canCapture={can.capturePhoto} />
      <WristbandCard patientId={patientId} issuedAt={wristbandIssuedAt} canIssue={can.issueWristband} label={label} />
    </div>
  );
}

function FlagsCard({ patientId, profile, canEdit }: { patientId: string; profile: IdProfileView; canEdit: boolean }) {
  const [flags, setFlags] = useState<IdFlag[]>(profile.flags);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const dirty = flags.length !== profile.flags.length || flags.some((f) => !profile.flags.includes(f));
  async function save() {
    setBusy(true);
    const res = await api<IdProfileView>(`/api/patients/${patientId}/id-profile`, { method: "PUT", body: { flags } });
    setBusy(false);
    if (res.ok) {
      toast.push({ tone: "success", message: "Identity needs saved. The next check uses them." });
      router.refresh();
    } else toast.push({ tone: "error", message: "Not saved. Try again." });
  }
  return (
    <section className="card p-4 md:p-5" aria-labelledby="flags-h">
      <h2 id="flags-h" className="text-lg font-bold">
        Identity needs
      </h2>
      <p className="mt-1 text-[0.9375rem] text-muted">These change which identity checks are offered for this patient.</p>
      <fieldset className="mt-3" disabled={!canEdit || busy}>
        <legend className="sr-only">Identity needs</legend>
        <div className="grid gap-1 sm:grid-cols-2">
          {ALL_FLAGS.map((f) => (
            <label key={f} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-[0.9375rem]">
              <input
                type="checkbox"
                className="size-5 accent-[var(--primary)]"
                checked={flags.includes(f)}
                onChange={(e) => setFlags((xs) => (e.target.checked ? [...xs, f] : xs.filter((x) => x !== f)))}
              />
              {FLAG_LABEL[f]}
            </label>
          ))}
        </div>
      </fieldset>
      {canEdit && (
        <button type="button" className="btn btn-primary mt-3" disabled={!dirty || busy} onClick={() => void save()}>
          Save identity needs
        </button>
      )}
    </section>
  );
}

async function downscale(file: File): Promise<{ mime: "image/jpeg"; dataBase64: string }> {
  const bmp = await createImageBitmap(file);
  const w = Math.min(480, bmp.width);
  const h = Math.round((bmp.height * w) / bmp.width);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, w, h);
  let q = 0.85;
  let url = canvas.toDataURL("image/jpeg", q);
  while (url.length > 390_000 && q > 0.4) {
    q -= 0.15;
    url = canvas.toDataURL("image/jpeg", q);
  }
  return { mime: "image/jpeg", dataBase64: url.split(",")[1] ?? "" };
}

function PhotoCard({ patientId, hasPhoto, bedLabel, canCapture }: { patientId: string; hasPhoto: boolean; bedLabel: string | null; canCapture: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const toast = useToast();
  const router = useRouter();
  const id = useId();
  async function upload() {
    if (!file || !consent) return;
    setBusy(true);
    try {
      const img = await downscale(file);
      const res = await api(`/api/patients/${patientId}/photo`, { body: { ...img, consentRecorded: true } });
      if (res.ok) {
        toast.push({ tone: "success", message: "Photo saved. The old photo is retired." });
        setFile(null);
        setConsent(false);
        setVersion((v) => v + 1);
        router.refresh();
      } else toast.push({ tone: "error", message: res.status === 413 ? "The photo is too large." : "Photo not saved. Try again." });
    } catch {
      toast.push({ tone: "error", message: "This file could not be read as a photo." });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card p-4 md:p-5" aria-labelledby="photo-h">
      <h2 id="photo-h" className="text-lg font-bold">
        Photo on file
      </h2>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
        <PatientPhoto key={version} patientId={patientId} hasPhoto={hasPhoto || version > 0} bedLabel={bedLabel} size={120} alt="Photo on file" />
        <div className="min-w-0 flex-1 text-[0.9375rem]">
          <p className="text-muted">Staff compare this photo with the patient in front of them during identity checks. The system does not recognise faces.</p>
          {canCapture && (
            <div className="mt-3 flex flex-col gap-3">
              <label htmlFor={id} className="btn btn-secondary w-fit cursor-pointer">
                <IconCamera size={18} />
                {file ? "Choose a different photo" : hasPhoto ? "Take a new photo" : "Take photo"}
              </label>
              <input id={id} type="file" accept="image/*" capture="user" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              {file && (
                <>
                  <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
                    <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--primary)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                    The patient or guardian agreed to the photo.
                  </label>
                  <button type="button" className="btn btn-primary w-fit" disabled={!consent || busy} onClick={() => void upload()}>
                    {busy ? "Saving" : "Save photo"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function WristbandCard({
  patientId,
  issuedAt,
  canIssue,
  label,
}: {
  patientId: string;
  issuedAt: string | null;
  canIssue: boolean;
  label: { name: string; dob: string; mrn: string; sexAge: string };
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [band, setBand] = useState<WristbandOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function issue() {
    setConfirmOpen(false);
    setBusy(true);
    const res = await api<WristbandOutput>(`/api/patients/${patientId}/wristbands`, { body: {} });
    setBusy(false);
    if (res.ok) {
      setBand(res.data);
      toast.push({ tone: "success", message: issuedAt ? "New wristband ready. The old one no longer works." : "Wristband ready to print." });
    } else toast.push({ tone: "error", message: "Wristband not issued. Try again." });
  }
  return (
    <section className="card p-4 md:p-5" aria-labelledby="band-h">
      <h2 id="band-h" className="flex items-center gap-2 text-lg font-bold">
        <IconWristband size={22} />
        Wristband
      </h2>
      <p className="mt-1 text-[0.9375rem] text-muted">
        {issuedAt ? `Current wristband printed ${fmtDate(issuedAt)}.` : "No wristband printed yet."} The code only finds the record; it never proves identity.
      </p>
      {band && (
        <div className="print-area mt-4 flex items-center gap-4 rounded-lg border border-line bg-white p-3 text-black">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(band.qrSvg)}`} alt="Wristband code" width={112} height={112} className="size-28 flex-none" />
          <div className="min-w-0 text-sm leading-snug">
            <p className="text-base font-bold">{label.name}</p>
            <p className="tabular">DOB {label.dob}</p>
            <p className="tabular">MRN {label.mrn}</p>
            <p>{label.sexAge}</p>
          </div>
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {band && (
          <button type="button" className="btn btn-primary" onClick={() => window.print()}>
            Print wristband
          </button>
        )}
        {canIssue && (
          <button type="button" className={band ? "btn btn-secondary" : "btn btn-primary"} disabled={busy} onClick={() => (issuedAt || band ? setConfirmOpen(true) : void issue())}>
            {issuedAt || band ? "Reprint wristband" : "Print wristband"}
          </button>
        )}
      </div>
      <Dialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Replace the wristband?"
        description="The old wristband stops working as soon as the new one is made. Remove the old wristband from the patient."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void issue()}>
              Make new wristband
            </button>
          </>
        }
      >
        <p className="text-[0.9375rem]">Check the patient&apos;s identity before putting on the new wristband.</p>
      </Dialog>
    </section>
  );
}
