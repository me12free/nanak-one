import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { BrandMark } from "@/components/shell/BrandMark";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto flex items-center justify-center gap-2">
          <BrandMark size={28} />
          <span className="font-heading text-[1.0625rem] font-bold">{BRAND.name}</span>
        </div>
        <div className="card mt-8 px-8 py-10">
          <svg aria-hidden="true" width="64" height="64" viewBox="0 0 64 64" className="mx-auto" fill="none">
            <rect x="14" y="8" width="36" height="48" rx="5" fill="var(--surface-2)" stroke="var(--border-strong)" strokeOpacity="0.5" />
            <path d="M22 22h20M22 30h14M22 38h18" stroke="var(--border-strong)" strokeOpacity="0.5" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="44" cy="44" r="10" fill="var(--surface)" stroke="var(--primary)" strokeWidth="2.5" />
            <path d="M51 51l5 5" stroke="var(--primary)" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          <p className="eyebrow mt-5">Error 404</p>
          <h1 className="mt-1 text-[1.5rem]">Page not found</h1>
          <p className="mt-2 text-[0.875rem] text-muted">This page or record does not exist, or the link is out of date.</p>
          <Link href="/" className="btn btn-primary mt-6">
            Go to start page
          </Link>
        </div>
      </div>
    </main>
  );
}
