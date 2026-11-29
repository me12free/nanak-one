import type { Metadata } from "next";
import QRCode from "qrcode";
import { BRAND } from "@/lib/brand";
import { publicVisitPass } from "@/lib/services/visitPass";

export const metadata: Metadata = { title: "Visit pass", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Public, signed-in or not: shows only the ticket number and the pass QR, never a name or anything clinical. */
export default async function VisitPassPage({ params }: { params: Promise<{ code: string }> }) {
  const raw = decodeURIComponent((await params).code);
  const pass = await publicVisitPass(raw);
  const qr = pass ? await QRCode.toString(pass.code, { type: "svg", errorCorrectionLevel: "M", margin: 2 }) : null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-4 p-6 text-center">
      <p className="text-sm font-semibold text-muted">{BRAND.name}</p>
      {pass && qr ? (
        <>
          <h1 className="text-xl font-bold">Visit pass</h1>
          <p className="text-muted">Ticket</p>
          <p className="tabular -mt-3 text-5xl font-bold" data-testid="pass-ticket">
            {pass.ticketLabel}
          </p>
          {/* Generated here from a code whose signature was just verified; it contains no user text. */}
          <div className="w-64 rounded-xl bg-white p-3" role="img" aria-label="Visit pass code" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="text-[0.9375rem]">Show this at any desk. Staff will still check who you are.</p>
        </>
      ) : (
        <>
          <h1 className="text-xl font-bold">This pass is not valid</h1>
          <p className="text-muted">It may be from another day, or the visit has ended. Ask at the desk.</p>
        </>
      )}
    </main>
  );
}
