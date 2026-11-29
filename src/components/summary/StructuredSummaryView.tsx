import type { StructuredSummary, SummaryItem } from "@/lib/contracts";
import { fmtShortDate, fmtDateTime } from "@/components/format";
import { IconAlertTriangle, IconFlask, IconImage, IconPill } from "@/components/icons";
import { CitationChip, type RecordMeta } from "./CitationChip";
import { FlagMark } from "./FlagMark";

type Href = (recordId: string) => string;

function Cites({ ids, meta, href, active }: { ids: string[]; meta: Map<string, RecordMeta>; href: Href; active?: string | null }) {
  return (
    <>
      {ids.map((id) => (
        <CitationChip key={id} recordId={id} meta={meta.get(id)} href={href(id)} active={active === id} />
      ))}
    </>
  );
}

function Section({ title, count, children, tone }: { title: string; count?: number; children: React.ReactNode; tone?: "danger" | "warn" }) {
  return (
    <section className="border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h2 className={`flex items-center gap-2 text-[0.75rem] font-medium uppercase tracking-[0.06em] ${tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn-text" : "text-muted"}`}>
        {tone && <IconAlertTriangle size={14} />}
        {title}
        {typeof count === "number" && <span className="tabular rounded-full bg-surface-2 px-1.5 text-[0.6875rem] normal-case tracking-normal text-muted">{count}</span>}
      </h2>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function ItemList({ items, meta, href, active, empty }: { items: SummaryItem[]; meta: Map<string, RecordMeta>; href: Href; active?: string | null; empty: string }) {
  if (items.length === 0) return <p className="text-[0.9375rem] text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <li key={i} className="text-[0.875rem] leading-7">
          {it.text}
          {it.at && <span className="tabular ml-1.5 text-[0.75rem] text-subtle">{fmtShortDate(it.at)}</span>}
          <Cites ids={it.sourceRecordIds} meta={meta} href={href} active={active} />
        </li>
      ))}
    </ul>
  );
}

export function StructuredSummaryView({
  summary,
  meta,
  href,
  active,
}: {
  summary: StructuredSummary;
  meta: Map<string, RecordMeta>;
  href: Href;
  active?: string | null;
}) {
  return (
    <div className="flex flex-col gap-4">
      {summary.allergies.length > 0 && (
        <section aria-label="Allergies" className="rounded-lg border border-danger bg-danger-bg px-4 py-3 text-danger-text">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <IconAlertTriangle size={18} />
            Allergies
          </h2>
          <ul className="mt-1.5 flex flex-col gap-1">
            {summary.allergies.map((a, i) => (
              <li key={i} className="text-[0.9375rem] font-semibold leading-7">
                {a.text}
                <Cites ids={a.sourceRecordIds} meta={meta} href={href} active={active} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {summary.contradictions.length > 0 && (
        <Section title="Records that disagree" tone="warn">
          <ItemList items={summary.contradictions} meta={meta} href={href} active={active} empty="" />
        </Section>
      )}

      <div className="@container">
        <div className="grid gap-x-8 gap-y-4 @3xl:grid-cols-2 @3xl:[&>section:nth-child(2)]:border-t-0 @3xl:[&>section:nth-child(2)]:pt-0">
          <Section title="Problems" count={summary.problems.length}>
            <ItemList items={summary.problems} meta={meta} href={href} active={active} empty="No problems recorded." />
          </Section>

          <Section title="Medicines" count={summary.medications.length}>
            <ItemList items={summary.medications} meta={meta} href={href} active={active} empty="No medicines recorded." />
          </Section>

          <Section title="Recent results" count={summary.results.length}>
            {summary.results.length === 0 ? (
              <p className="text-[0.9375rem] text-muted">No results recorded.</p>
            ) : (
              <div className="-mx-1 overflow-x-auto px-1">
                <table className="w-full min-w-[420px] text-left text-[0.9375rem]">
                  <thead>
                    <tr className="border-b border-line text-sm text-muted">
                      <th scope="col" className="py-1.5 pr-3 font-semibold">Test</th>
                      <th scope="col" className="py-1.5 pr-3 font-semibold">Latest</th>
                      <th scope="col" className="py-1.5 pr-3 font-semibold">Earlier</th>
                      <th scope="col" className="py-1.5 font-semibold">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.results.map((r, i) => (
                      <tr key={i} className="border-b border-line align-top last:border-b-0">
                        <th scope="row" className="py-2 pr-3 font-semibold">{r.testName}</th>
                        <td className="tabular py-2 pr-3">
                          <span className="font-semibold">{r.value}</span>
                          {r.unit ? ` ${r.unit}` : ""}
                          <FlagMark flag={r.flag} />
                          {r.at && <span className="block text-sm text-muted">{fmtShortDate(r.at)}</span>}
                        </td>
                        <td className="tabular py-2 pr-3 text-sm text-muted">
                          {r.previous.length === 0
                            ? "None"
                            : r.previous.slice(0, 2).map((p) => (
                                <span key={p.sourceRecordId + p.at} className="block">
                                  {p.value} ({fmtShortDate(p.at)})
                                </span>
                              ))}
                        </td>
                        <td className="py-1.5">
                          <Cites ids={r.sourceRecordIds} meta={meta} href={href} active={active} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Recent events" count={summary.events.length}>
            <ItemList items={summary.events} meta={meta} href={href} active={active} empty="No events recorded." />
          </Section>

          {summary.orders.length > 0 && (
            <Section title="Orders" count={summary.orders.length}>
              <ul className="flex flex-col gap-1.5">
                {summary.orders.map((o) => {
                  const Icon = o.kind === "medication" ? IconPill : o.kind === "lab" ? IconFlask : IconImage;
                  return (
                    <li key={o.id} className="flex gap-2 text-[0.9375rem] leading-7">
                      <Icon size={18} className="mt-1 flex-none text-muted" />
                      <span>
                        {o.text}
                        <span className="ml-1.5 text-sm text-muted">
                          {o.status === "active" ? (o.dueAt ? `due ${fmtDateTime(o.dueAt)}` : "active") : o.status}
                        </span>
                        <Cites ids={o.sourceRecordIds} meta={meta} href={href} active={active} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
