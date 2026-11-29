import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { getDisplay } from "@/lib/services/queues";
import { STAGES, STAGE_LABEL, STAGE_LABEL_SW } from "@/lib/flow/opd";
import { roomSw } from "@/lib/flow/speech";
import { BrandMark } from "@/components/shell/BrandMark";
import { ForbiddenPanel } from "@/components/ui/States";
import { load, requirePermission } from "../../../(app)/_server/page";
import { servicePointName } from "../../../(app)/queues/points";
import { AutoRefresh } from "./AutoRefresh";
import { DisplayAnnouncer } from "./DisplayAnnouncer";

export const metadata: Metadata = { title: "Queue display" };
export const dynamic = "force-dynamic";

function swRoom(room: string | null): string | null {
  return room ? roomSw(room) : null;
}

export default async function QueueDisplayPage({ params }: { params: Promise<{ servicePoint: string }> }) {
  const raw = (await params).servicePoint;
  if (!/^[A-Za-z0-9-]{2,20}$/.test(raw)) notFound();
  const sp = raw.toUpperCase();
  const { session } = await requirePermission("queue.call");
  const res = await load(() => getDisplay(session, sp));
  if (!res.ok) return <ForbiddenPanel />;
  const d = res.data;
  const title = d.title === sp ? servicePointName(sp) : d.title;
  const now = d.nowCalling[0] ?? null;
  const showsNames = [...d.nowCalling, ...d.next].some((t) => t.text !== t.label);
  return (
    <main className="flex min-h-dvh flex-col bg-[var(--brand-navy)] text-white" style={{ colorScheme: "dark" }}>
      <AutoRefresh seconds={5} />
      <header className="flex items-center justify-between gap-4 border-b border-white/10 px-8 py-4">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/hospital-mark.svg" alt="Guru Nanak Ramgarhia Sikh Hospital" width={40} height={40} className="size-10" />
          <div className="leading-tight">
            <p className="font-heading text-[1.375rem] font-bold">{title}</p>
            <p className="text-[0.875rem] text-[#B7C5E6]">Please wait until your ticket number is called / Tafadhali subiri hadi nambari yako ya tiketi iitwe</p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-[0.875rem] text-[#B7C5E6]">
          <DisplayAnnouncer calls={d.nowCalling.map((c) => ({ key: c.key, label: c.label, room: c.room }))} />
          <span className="flex items-center gap-2">
            <BrandMark size={24} />
            {BRAND.name}
          </span>
        </div>
      </header>
      {d.paused && (
        <p role="status" className="bg-[#F2C94C] px-8 py-2 text-center text-[1.125rem] font-semibold text-[#1B2440]">
          This room is paused for a short time. Please keep your ticket. / Chumba hiki kimesimama kwa muda. Tafadhali weka tiketi yako.
        </p>
      )}
      <div className="grid flex-1 gap-5 p-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="now-h" className="flex flex-col rounded-2xl bg-white/[0.06] p-6 ring-1 ring-white/10">
          <h1 id="now-h" className="text-[1.125rem] font-medium uppercase tracking-[0.14em] text-[#9FB4E8]">
            Now calling <span className="normal-case tracking-normal text-[#7F95C8]">/ Sasa tunaita</span>
          </h1>
          {now ? (
            <div role="status" aria-live="polite" className="my-auto py-6 text-center">
              <p className="font-heading text-[8rem] font-bold leading-none tracking-tight tabular-nums lg:text-[10rem]">{now.label}</p>
              {now.text !== now.label && <p className="mt-3 text-[2.25rem] font-semibold">{now.text.slice(now.label.length + 2)}</p>}
              <p className="mt-4 text-[2rem] font-medium">
                Ticket {now.label} &gt; {now.room ?? title}
              </p>
              <p className="mt-1 text-[1.25rem] text-[#B7C5E6]">
                Tiketi {now.label} &gt; {swRoom(now.room) ?? title}
              </p>
            </div>
          ) : (
            <div className="my-auto py-6 text-center">
              <p className="text-[1.75rem] font-medium">Please have your ticket ready</p>
              <p className="mt-1 text-[1.25rem] text-[#B7C5E6]">Tafadhali kuwa na tiketi yako tayari</p>
            </div>
          )}
          {d.nowCalling.length > 1 && (
            <ul aria-label="Also called" className="grid gap-2 border-t border-white/10 pt-4 [grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))]">
              {d.nowCalling.slice(1, 7).map((c) => (
                <li key={c.key} className="flex items-baseline justify-between gap-3 rounded-lg bg-white/[0.06] px-4 py-2">
                  <span className="font-mono text-[1.75rem] font-semibold tabular-nums">{c.text}</span>
                  <span className="text-[1.125rem] text-[#B7C5E6]">&gt; {c.room ?? title}</span>
                </li>
              ))}
            </ul>
          )}
          <ol aria-label="Your visit today" className="mt-4 grid grid-cols-5 gap-2 border-t border-white/10 pt-4">
            {STAGES.map((st, i) => (
              <li key={st} className="flex flex-col items-center gap-1 text-center">
                <span className="grid size-9 place-items-center rounded-full bg-white/10 font-heading text-[1rem] font-bold ring-1 ring-white/20">{i + 1}</span>
                <span className="text-[0.9375rem] font-medium leading-tight">{STAGE_LABEL[st]}</span>
                <span className="text-[0.8125rem] leading-tight text-[#9FB4E8]">{STAGE_LABEL_SW[st]}</span>
              </li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="next-h" className="rounded-2xl bg-white/[0.04] p-6 ring-1 ring-white/10">
          <h2 id="next-h" className="text-[1.125rem] font-medium uppercase tracking-[0.14em] text-[#9FB4E8]">
            Next <span className="normal-case tracking-normal text-[#7F95C8]">/ Wanaofuata</span>
          </h2>
          {d.next.length === 0 ? (
            <p className="mt-4 text-[1.25rem] text-[#B7C5E6]">Nobody waiting / Hakuna anayesubiri</p>
          ) : (
            <ol className="mt-3 flex flex-col divide-y divide-white/10">
              {d.next.map((t, i) => (
                <li key={`${t.label}-${i}`} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="font-mono text-[1.75rem] font-medium tabular-nums">{t.text}</span>
                  <span className="text-[1rem] text-[#B7C5E6]">{d.combined ? t.room : i === 0 ? "Next / Anayefuata" : `${i + 1} in line / wa ${i + 1} kwenye foleni`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      <footer className="flex items-center justify-between border-t border-white/10 px-8 py-3 text-[0.875rem] text-[#7F95C8]">
        <span>Only ticket numbers{showsNames ? " and first names" : ""} are shown. Staff confirm your name and date of birth at the desk.</span>
        <span>Nambari za tiketi pekee zinaonyeshwa.</span>
      </footer>
    </main>
  );
}
