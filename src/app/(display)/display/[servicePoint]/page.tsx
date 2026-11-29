import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BRAND } from "@/lib/brand";
import { getQueue } from "@/lib/services/queues";
import { BrandMark } from "@/components/shell/BrandMark";
import { ForbiddenPanel } from "@/components/ui/States";
import { load, requirePermission } from "../../../(app)/_server/page";
import { servicePointName } from "../../../(app)/queues/points";
import { AutoRefresh } from "./AutoRefresh";

export const metadata: Metadata = { title: "Queue display" };

const VISIT_STEPS: [string, string][] = [
  ["Registration", "Usajili"],
  ["Triage", "Vipimo vya awali"],
  ["Consultation", "Kuonana na daktari"],
  ["Laboratory", "Maabara"],
  ["Pharmacy", "Duka la dawa"],
];
export const dynamic = "force-dynamic";

export default async function QueueDisplayPage({ params }: { params: Promise<{ servicePoint: string }> }) {
  const raw = (await params).servicePoint;
  if (!/^[A-Za-z0-9-]{2,20}$/.test(raw)) notFound();
  const sp = raw.toUpperCase();
  const { session } = await requirePermission("queue.call");
  const res = await load(() => getQueue(session, sp));
  if (!res.ok) return <ForbiddenPanel />;
  const room = servicePointName(sp);
  const called = [...res.data.called].sort((a, b) => (b.calledAt ?? "").localeCompare(a.calledAt ?? ""));
  const now = called[0] ?? null;
  const next = res.data.waiting.slice(0, 8);
  return (
    <main className="flex min-h-dvh flex-col bg-[var(--brand-navy)] text-white" style={{ colorScheme: "dark" }}>
      <AutoRefresh seconds={10} />
      <header className="flex items-center justify-between gap-4 border-b border-white/10 px-8 py-5">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/hospital-mark.svg" alt="Guru Nanak Ramgarhia Sikh Hospital" width={40} height={40} className="size-10" />
          <div className="leading-tight">
            <p className="font-heading text-[1.375rem] font-bold">{room}</p>
            <p className="text-[0.875rem] text-[#B7C5E6]">Please wait until your ticket number is called / Tafadhali subiri hadi nambari yako ya tiketi iitwe</p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-[0.875rem] text-[#B7C5E6]">
          <BrandMark size={24} />
          {BRAND.name}
        </div>
      </header>
      <div className="grid flex-1 gap-6 p-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="now-h" className="flex flex-col rounded-2xl bg-white/[0.06] p-8 ring-1 ring-white/10">
          <h1 id="now-h" className="text-[1.125rem] font-medium uppercase tracking-[0.14em] text-[#9FB4E8]">
            Now calling <span className="normal-case tracking-normal text-[#7F95C8]">/ Sasa tunaita</span>
          </h1>
          {now ? (
            <div role="status" aria-live="polite" className="my-auto py-8 text-center">
              <p className="font-heading text-[8rem] font-bold leading-none tracking-tight tabular-nums lg:text-[11rem]">{now.ticketLabel || now.ticketNo}</p>
              <p className="mt-6 text-[2rem] font-medium">
                Ticket {now.ticketLabel || now.ticketNo}, {room}
              </p>
              <p className="mt-1 text-[1.25rem] text-[#B7C5E6]">
                Tiketi {now.ticketLabel || now.ticketNo}, {room}
              </p>
            </div>
          ) : (
            <div className="my-auto py-6 text-center">
              <p className="text-[1.75rem] font-medium">Please have your ticket ready</p>
              <p className="mt-1 text-[1.25rem] text-[#B7C5E6]">Tafadhali kuwa na tiketi yako tayari</p>
              <p className="mt-4 text-[1rem] text-[#9FB4E8]">No ticket called yet / Bado hakuna tiketi iliyoitwa</p>
            </div>
          )}
          <ol aria-label="Your visit today" className="mt-6 grid grid-cols-5 gap-2 border-t border-white/10 pt-6">
            {VISIT_STEPS.map(([en, sw], i) => (
              <li key={en} className="flex flex-col items-center gap-2 text-center">
                <span className="grid size-10 place-items-center rounded-full bg-white/10 font-heading text-[1.125rem] font-bold ring-1 ring-white/20">{i + 1}</span>
                <span className="text-[1rem] font-medium leading-tight">{en}</span>
                <span className="text-[0.875rem] leading-tight text-[#9FB4E8]">{sw}</span>
              </li>
            ))}
          </ol>
          {called.length > 1 && (
            <p className="text-[1rem] text-[#B7C5E6]">
              Called before: <span className="font-mono text-white">{called.slice(1, 6).map((t) => t.ticketLabel || t.ticketNo).join("   ")}</span>
            </p>
          )}
        </section>
        <section aria-labelledby="next-h" className="rounded-2xl bg-white/[0.04] p-8 ring-1 ring-white/10">
          <h2 id="next-h" className="text-[1.125rem] font-medium uppercase tracking-[0.14em] text-[#9FB4E8]">
            Next <span className="normal-case tracking-normal text-[#7F95C8]">/ Wanaofuata</span>
          </h2>
          {next.length === 0 ? (
            <p className="mt-6 text-[1.25rem] text-[#B7C5E6]">Nobody waiting / Hakuna anayesubiri</p>
          ) : (
            <ol className="mt-6 flex flex-col divide-y divide-white/10">
              {next.map((t, i) => (
                <li key={t.id} className="flex items-center justify-between py-3.5">
                  <span className="font-mono text-[2rem] font-medium tabular-nums">{t.ticketLabel || t.ticketNo}</span>
                  <span className="text-[1rem] text-[#B7C5E6]">{i === 0 ? "Next / Anayefuata" : `${i + 1} in line / wa ${i + 1} kwenye foleni`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
      <footer className="flex items-center justify-between border-t border-white/10 px-8 py-4 text-[0.875rem] text-[#7F95C8]">
        <span>Only ticket numbers are shown. Staff confirm your name and date of birth at the desk.</span>
        <span>Nambari za tiketi pekee zinaonyeshwa.</span>
      </footer>
    </main>
  );
}
