"use client";

import { CaptureSource, type CaptureError } from "@/components/ui/CaptureSource";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { IdFlag, IdProfileView, NoPhotoReason, WristbandOutput } from "@/lib/contracts";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { Dialog } from "@/components/ui/Dialog";
import { FLAG_LABEL } from "./flags";
import { PatientPhoto } from "./PatientPhoto";
import { IconWristband } from "@/components/icons";
import { fmtDate } from "@/components/format";

const ALL_FLAGS: IdFlag[] = ["no_fingerprint", "visual_impairment", "hearing_impairment", "non_verbal", "cognitive_impairment", "unconscious_or_emergency", "no_id", "prefers_no_photo"];

const NO_PHOTO_REASON: Record<NoPhotoReason, string> = {
  religious_or_cultural: "Religious or cultural",
  privacy: "Privacy",
  other: "Other, or no reason given",
};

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
    <div className="grid gap-3 lg:grid-cols-2 lg:items-start">
      <div className="flex min-w-0 flex-col gap-3">
        <FlagsCard key={`${profile.flags.join(",")}:${profile.noPhotoReason ?? ""}`} patientId={patientId} profile={profile} canEdit={can.editProfile} />
        <PhotoCard
          patientId={patientId}
          hasPhoto={hasPhoto}
          bedLabel={bedLabel}
          canCapture={can.capturePhoto}
          noPhoto={profile.flags.includes("prefers_no_photo")}
          flags={profile.flags}
          canEditProfile={can.editProfile}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <section className="card p-4 md:p-5" aria-labelledby="guardians-h">
          <h2 id="guardians-h" className="text-lg font-bold">
            Guardians and next of kin
          </h2>
          {profile.guardians.length === 0 ? (
            <p className="mt-1 text-[0.9375rem] text-muted">None recorded.</p>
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
        <WristbandCard patientId={patientId} issuedAt={wristbandIssuedAt} canIssue={can.issueWristband} label={label} />
      </div>
    </div>
  );
}

function FlagsCard({ patientId, profile, canEdit }: { patientId: string; profile: IdProfileView; canEdit: boolean }) {
  const [flags, setFlags] = useState<IdFlag[]>(profile.flags);
  const [reason, setReason] = useState<NoPhotoReason | "">(profile.noPhotoReason ?? "");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const reasonId = useId();
  const noPhoto = flags.includes("prefers_no_photo");
  const dirty =
    flags.length !== profile.flags.length || flags.some((f) => !profile.flags.includes(f)) || (noPhoto && (reason || null) !== (profile.noPhotoReason ?? null));
  async function save() {
    setBusy(true);
    const res = await api<IdProfileView>(`/api/patients/${patientId}/id-profile`, {
      method: "PUT",
      body: { flags, ...(noPhoto ? { noPhotoReason: reason || null } : {}) },
    });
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
            <label key={f} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-1 text-[0.9375rem] lg:min-h-9">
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
        {noPhoto && (
          <div className="mt-2 rounded-lg bg-surface-2 p-3">
            <label htmlFor={reasonId} className="label">
              Reason (optional)
            </label>
            <select id={reasonId} className="select max-w-xs" value={reason} onChange={(e) => setReason(e.target.value as NoPhotoReason | "")}>
              <option value="">Not recorded</option>
              {(Object.keys(NO_PHOTO_REASON) as NoPhotoReason[]).map((r) => (
                <option key={r} value={r}>
                  {NO_PHOTO_REASON[r]}
                </option>
              ))}
            </select>
            <p className="hint mt-1.5">No photo or face check is offered. If the patient asks, a staff member of the same sex can do the check.</p>
          </div>
        )}
      </fieldset>
      {canEdit && (
        <button type="button" className="btn btn-primary mt-3" disabled={!dirty || busy} onClick={() => void save()}>
          Save identity needs
        </button>
      )}
    </section>
  );
}

/** Patient photos are stored small: 480 px wide JPEG under about 290 KB. */
function toJpeg(src: HTMLCanvasElement): { mime: "image/jpeg"; dataBase64: string } {
  const w = Math.min(480, src.width);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = Math.round((src.height * w) / src.width);
  canvas.getContext("2d")?.drawImage(src, 0, 0, canvas.width, canvas.height);
  let q = 0.85;
  let url = canvas.toDataURL("image/jpeg", q);
  while (url.length > 390_000 && q > 0.4) {
    q -= 0.15;
    url = canvas.toDataURL("image/jpeg", q);
  }
  canvas.width = 0;
  src.width = 0;
  return { mime: "image/jpeg", dataBase64: url.split(",")[1] ?? "" };
}

function PhotoCard({
  patientId,
  hasPhoto,
  bedLabel,
  canCapture,
  noPhoto,
  flags,
  canEditProfile,
}: {
  patientId: string;
  hasPhoto: boolean;
  bedLabel: string | null;
  canCapture: boolean;
  noPhoto: boolean;
  flags: IdFlag[];
  canEditProfile: boolean;
}) {
  const [shot, setShot] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<CaptureError | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removed, setRemoved] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const toast = useToast();
  const router = useRouter();
  const id = useId();
  const onFile = !removed && (hasPhoto || version > 0);
  const [agreeOpen, setAgreeOpen] = useState(false);
  async function allowPhoto() {
    setBusy(true);
    const res = await api<IdProfileView>(`/api/patients/${patientId}/id-profile`, { method: "PUT", body: { flags: flags.filter((f) => f !== "prefers_no_photo") } });
    setBusy(false);
    setAgreeOpen(false);
    if (res.ok) {
      toast.push({ tone: "success", message: "Recorded. A photo can be taken now, with consent." });
      router.refresh();
    } else toast.push({ tone: "error", message: "Not saved. Try again." });
  }
  async function remove() {
    setBusy(true);
    const res = await api(`/api/patients/${patientId}/photo`, { method: "DELETE", body: { reason: removeReason.trim() } });
    setBusy(false);
    setRemoveOpen(false);
    if (res.ok) {
      toast.push({ tone: "success", message: "Photo and face data removed." });
      setRemoved(true);
      setVersion((v) => v + 1);
      router.refresh();
    } else toast.push({ tone: "error", message: "Not removed. Try again." });
  }
  async function upload() {
    if (!shot || !consent) return;
    setBusy(true);
    const res = await api(`/api/patients/${patientId}/photo`, { body: { mime: "image/jpeg", dataBase64: shot, consentRecorded: true } });
    setBusy(false);
    if (res.ok) {
      toast.push({ tone: "success", message: "Photo saved. The old photo is retired." });
      setShot(null);
      setRemoved(false);
      setConsent(false);
      setVersion((v) => v + 1);
      router.refresh();
    } else toast.push({ tone: "error", message: res.status === 413 ? "The photo is too large." : "Photo not saved. Try again." });
  }
  return (
    <section className="card p-4 md:p-5" aria-labelledby="photo-h">
      <h2 id="photo-h" className="text-lg font-bold">
        Photo on file
      </h2>
      <p className="text-[0.8125rem] text-muted">Taken only with consent. Kept in this hospital&apos;s system and used only to check identity.</p>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
        {!noPhoto && <PatientPhoto key={version} patientId={patientId} hasPhoto={onFile} bedLabel={bedLabel} size={120} alt="Photo on file" />}
        <div className="min-w-0 flex-1 text-[0.9375rem]">
          {noPhoto ? null : onFile ? (
            <p className="text-muted">Staff compare this photo with the patient during identity checks, and the face check compares the camera picture with it on this hospital&apos;s server.</p>
          ) : (
            <p className="font-semibold">No photo on file: take one now (with consent).</p>
          )}
          {noPhoto && (
            <div className="rounded-lg border border-line bg-surface-2 p-3">
              <p className="font-semibold">Patient prefers no photo: not offered.</p>
              <p className="mt-0.5 text-sm text-muted">Identity checks use other methods. If the patient asks, a staff member of the same sex can do the check.</p>
              {canEditProfile && (
                <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={() => setAgreeOpen(true)}>
                  The patient now agrees to a photo
                </button>
              )}
            </div>
          )}
          {canCapture && !noPhoto && (
            <div className="mt-3 flex flex-col gap-3">
              <p className="label mb-0">{onFile ? "Replace the photo" : "Take a photo"}</p>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5">
                <input type="checkbox" className="mt-0.5 size-5 flex-none accent-[var(--primary)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
                The patient or guardian agreed to the photo.
              </label>
              {shot ? (
                <div className="flex flex-col gap-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`data:image/jpeg;base64,${shot}`} alt="New photo, not saved yet" className="aspect-[3/4] w-full max-w-[12rem] rounded-xl border border-line object-cover" />
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button type="button" className="btn btn-primary" disabled={!consent || busy} onClick={() => void upload()}>
                      {busy ? "Saving" : "Save photo"}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setShot(null)}>
                      Retake
                    </button>
                  </div>
                </div>
              ) : (
                <CaptureSource
                  aspect={0.75}
                  facing="user"
                  disabled={!consent}
                  maxSide={1280}
                  hint="Face the patient towards the camera, in good light, with nothing covering the face."
                  onCapture={(c) => {
                    setCaptureError(null);
                    setShot(toJpeg(c).dataBase64);
                  }}
                  onError={setCaptureError}
                />
              )}
              {!consent && !shot && <p className="hint">Tick consent first to use the camera or upload a photo.</p>}
              {captureError && (
                <p role="alert" className="field-error">
                  {captureError.title} {captureError.body}
                </p>
              )}
              {onFile && (
                <button type="button" className="btn btn-danger-outline w-fit" onClick={() => setRemoveOpen(true)}>
                  Remove photo and face data
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <Dialog
        open={agreeOpen}
        onClose={() => setAgreeOpen(false)}
        title="The patient now agrees to a photo?"
        description="Only continue if the patient (or guardian) has just said yes. This change is recorded."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setAgreeOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void allowPhoto()}>
              Yes, the patient agrees
            </button>
          </>
        }
      >
        <p className="text-[0.9375rem]">The photo card and the face check will be offered again. A photo is still only taken with consent.</p>
      </Dialog>
      <Dialog
        open={removeOpen}
        onClose={() => setRemoveOpen(false)}
        tone="danger"
        title="Remove photo and face data?"
        description="The photo on file, earlier photos and the face data used for the face check are deleted. This is recorded. The face check will not be offered until a new photo is taken."
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setRemoveOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" disabled={busy || removeReason.trim().length < 10} onClick={() => void remove()}>
              Remove
            </button>
          </>
        }
      >
        <label htmlFor={`${id}-rr`} className="label">
          Reason (at least 10 characters)
        </label>
        <textarea id={`${id}-rr`} className="textarea" maxLength={300} value={removeReason} onChange={(e) => setRemoveReason(e.target.value)} />
      </Dialog>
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
