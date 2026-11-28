import type { SourceRecordDetail } from "@/lib/contracts";
import { ORIGIN_LABEL, fmtDate, fmtDateTime, sexLong } from "@/components/format";
import { FlagMark } from "./FlagMark";

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 py-1.5 text-[0.9375rem]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}

export function SourceRecordView({ record, headingLevel = 2 }: { record: SourceRecordDetail; headingLevel?: 1 | 2 }) {
  const H = headingLevel === 1 ? "h1" : "h2";
  const c = record.clinical;
  return (
    <article>
      <p className="text-sm font-semibold text-muted">
        {ORIGIN_LABEL[record.origin] ?? record.origin} | <time dateTime={record.recordedAt}>{fmtDateTime(record.recordedAt)}</time>
      </p>
      <H className="mt-0.5 text-xl font-bold">{record.title}</H>
      <p className="mt-1 text-sm text-muted">
        Reference {record.originRef}. Received {fmtDate(record.receivedAt)}.
      </p>

      <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Identity as written on the record</h3>
      <dl className="mt-1 divide-y divide-line">
        <Row label="Name" value={<span className="font-semibold">{record.identity.rawName}</span>} />
        <Row label="Date of birth" value={record.identity.rawDob ?? "Not recorded"} />
        <Row label="Sex" value={sexLong(record.identity.sex)} />
        {record.identity.phoneMasked && <Row label="Phone" value={<span className="tabular">{record.identity.phoneMasked}</span>} />}
        {record.identity.nationalIdMasked && <Row label="National ID" value={<span className="tabular">{record.identity.nationalIdMasked}</span>} />}
        {record.identity.shaMasked && <Row label="SHA number" value={<span className="tabular">{record.identity.shaMasked}</span>} />}
      </dl>

      {!c ? (
        <p className="mt-5 rounded-lg bg-surface-2 px-3 py-3 text-[0.9375rem] text-muted">
          Clinical content is hidden until this record is confirmed as belonging to a patient.
        </p>
      ) : (
        <>
          {c.observations.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Results</h3>
              <div className="mt-1 overflow-x-auto">
                <table className="w-full text-left text-[0.9375rem]">
                  <thead>
                    <tr className="border-b border-line text-sm text-muted">
                      <th scope="col" className="py-1.5 pr-3 font-semibold">Test</th>
                      <th scope="col" className="py-1.5 pr-3 font-semibold">Result</th>
                      <th scope="col" className="py-1.5 font-semibold">Range</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.observations.map((o) => (
                      <tr key={o.id} className="border-b border-line align-top">
                        <th scope="row" className="py-2 pr-3 font-normal">{o.rawName}</th>
                        <td className="tabular py-2 pr-3 font-semibold">
                          {o.valueNum ?? o.valueText ?? ""} {o.unit ?? ""} <FlagMark flag={o.flag} />
                        </td>
                        <td className="tabular py-2 text-muted">
                          {o.refLow !== null || o.refHigh !== null ? `${o.refLow ?? ""} to ${o.refHigh ?? ""}` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {c.conditions.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Diagnoses and allergies</h3>
              <ul className="mt-1 flex flex-col gap-1.5 text-[0.9375rem]">
                {c.conditions.map((x) => (
                  <li key={x.id} className={x.category === "allergy" ? "font-semibold text-danger" : ""}>
                    {x.category === "allergy" ? "Allergy: " : ""}
                    {x.text}
                    {x.code ? <span className="ml-1 text-sm font-normal text-muted">({x.code})</span> : null}
                    {x.clinicalStatus !== "active" ? <span className="ml-1 text-sm font-normal text-muted">{x.clinicalStatus}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          {c.medications.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Medicines</h3>
              <ul className="mt-1 flex flex-col gap-1.5 text-[0.9375rem]">
                {c.medications.map((m) => (
                  <li key={m.id}>
                    <span className="font-semibold">{m.drug}</span> {[m.dose, m.route, m.frequency].filter(Boolean).join(", ")}
                    {m.status !== "active" ? <span className="ml-1 text-sm text-muted">({m.status})</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          {c.order && (
            <>
              <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Order</h3>
              <p className="mt-1 text-[0.9375rem]">
                <span className="font-semibold">{c.order.display}</span> {[c.order.dose, c.order.route, c.order.frequency].filter(Boolean).join(", ")}
                <span className="block text-sm text-muted">
                  Ordered {fmtDateTime(c.order.orderedAt)}
                  {c.order.dueAt ? `, due ${fmtDateTime(c.order.dueAt)}` : ""}. Status: {c.order.status}.
                </span>
              </p>
            </>
          )}
          {c.notes.length > 0 && (
            <>
              <h3 className="mt-5 text-sm font-bold uppercase tracking-wide text-muted">Notes</h3>
              <ul className="mt-1 flex flex-col gap-2 text-[0.9375rem]">
                {c.notes.map((n) => (
                  <li key={n.id} className="whitespace-pre-wrap rounded-lg bg-surface-2 px-3 py-2">
                    <span className="block text-xs font-semibold uppercase text-muted">{n.kind}</span>
                    {n.text}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </article>
  );
}
