import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { env } from "@/lib/env";
import { BrandMark } from "@/components/shell/BrandMark";
import { LoginForm } from "@/components/auth/LoginForm";
import { ThemeToggle } from "@/components/shell/ThemeToggle";
import { IconInfo } from "@/components/icons";

export const metadata: Metadata = { title: "Sign in" };

const HOSPITAL = "Guru Nanak Ramgarhia Sikh Hospital";

function safeNext(v: string | string[] | undefined): string {
  const s = Array.isArray(v) ? v[0] : v;
  if (!s || !s.startsWith("/") || s.startsWith("//") || s.startsWith("/login")) return "/";
  return s;
}

function demoMode(): boolean {
  try {
    return env().seedDemo;
  } catch {
    return false;
  }
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const demo = demoMode();
  const notice = sp.expired
    ? "You were signed out after a period of inactivity. Sign in again."
    : sp.switch
      ? "Signed out. The next person can sign in."
      : sp.signedout
        ? "You have signed out."
        : null;
  return (
    <div className="grid min-h-dvh bg-surface lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <BrandPanel />
      <main className="relative flex min-h-dvh flex-col px-6 py-8 sm:px-10 lg:py-10">
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeToggle />
        </div>
        <div className="flex items-center justify-between gap-4 pr-12 lg:hidden">
          <div className="flex items-center gap-2.5">
            <BrandMark size={30} />
            <div className="leading-tight">
              <p className="font-heading text-[1.0625rem] font-bold tracking-tight">{BRAND.name}</p>
              <p className="text-[0.75rem] text-muted">for {HOSPITAL}</p>
            </div>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[380px] flex-1 flex-col justify-center py-10">
          <h1 className="text-[1.75rem] leading-tight">Sign in</h1>
          <p className="mb-7 mt-1.5 text-[0.9375rem] text-muted">Use your hospital staff ID and password.</p>
          {notice && (
            <p role="status" className="mb-5 flex gap-2 rounded-md border border-primary/20 bg-primary-tint px-3 py-2.5 text-[0.875rem]">
              <IconInfo size={17} className="mt-0.5 flex-none text-primary" />
              {notice}
            </p>
          )}
          <LoginForm next={safeNext(sp.next)} demo={demo} />
          <p className="mt-8 border-t border-line pt-5 text-[0.8125rem] text-muted">
            Need help? Contact the IT service desk.
            <span className="mt-1 block text-subtle">On a shared computer, sign out when you leave.</span>
          </p>
        </div>
        <div className="mx-auto flex w-full max-w-[380px] items-center justify-between gap-3 text-[0.75rem] text-subtle">
          <span>
            {BRAND.name} for {HOSPITAL}
          </span>
          {demo && <span className="demo-mark">Synthetic demo data</span>}
        </div>
      </main>
    </div>
  );
}

const CROSS = [
  [2, 0], [2, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [2, 3], [2, 4],
];

function BrandPanel() {
  return (
    <section
      aria-label={HOSPITAL}
      className="relative hidden overflow-hidden text-white lg:flex lg:flex-col"
      style={{ background: "linear-gradient(160deg, var(--brand-navy) 0%, #02307A 58%, #0A3BAA 100%)" }}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice" viewBox="0 0 720 900">
        <defs>
          <pattern id="nk-grid" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M36 0H0V36" fill="none" stroke="rgb(255 255 255 / 0.05)" strokeWidth="1" />
          </pattern>
          <linearGradient id="nk-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset="0.35" stopColor="#fff" stopOpacity="1" />
            <stop offset="0.8" stopColor="#fff" stopOpacity="1" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="nk-mask">
            <rect width="720" height="900" fill="url(#nk-fade)" />
          </mask>
        </defs>
        <rect width="720" height="900" fill="url(#nk-grid)" mask="url(#nk-mask)" />
        <g transform="translate(432 270)">
          {CROSS.map(([x, y], i) => (
            <rect key={i} x={x * 54} y={y * 54} width="50" height="50" rx="4" fill={x === 2 && y === 2 ? "rgb(143 166 255 / 0.22)" : "rgb(143 166 255 / 0.09)"} stroke="rgb(143 166 255 / 0.22)" strokeWidth="1" />
          ))}
          <rect x="-26" y="-26" width="322" height="322" rx="10" fill="none" stroke="rgb(255 255 255 / 0.07)" />
          <rect x="-62" y="-62" width="394" height="394" rx="14" fill="none" stroke="rgb(255 255 255 / 0.04)" />
        </g>
      </svg>
      <div className="relative flex flex-1 flex-col px-12 py-10 xl:px-16">
        <div className="inline-flex self-start rounded-md bg-white px-4 py-3 shadow-e2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/hospital-logo.png" alt={HOSPITAL} width={208} height={69} className="h-[52px] w-auto" />
        </div>
        <div className="my-auto max-w-[22rem] py-10">
          <p className="text-[0.75rem] font-medium uppercase tracking-[0.16em] text-[#9FB4E8]">Staff sign-in</p>
          <div className="mt-4 flex items-center gap-3">
            <BrandMark size={40} />
            <p className="font-heading text-[2.25rem] font-bold leading-none tracking-tight">{BRAND.name}</p>
          </div>
          <p className="mt-5 text-[1.1875rem] leading-snug text-[#D5DDF0]">{BRAND.tagline}</p>
        </div>
        <div className="flex items-center gap-4">
          <span aria-hidden="true" className="h-1 w-10 rounded-full bg-[var(--brand-gold)]" />
          <p className="text-[0.8125rem] text-[#B7C5E6]">Compassionate Healthcare</p>
        </div>
      </div>
    </section>
  );
}
