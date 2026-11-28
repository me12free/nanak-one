"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { IconClose } from "@/components/icons";

export function SourcePanelShell({ closeHref, title, children }: { closeHref: string; title: string; children: React.ReactNode }) {
  const router = useRouter();
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") router.push(closeHref, { scroll: false });
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [closeHref, router]);
  return (
    <>
      <button
        type="button"
        aria-label="Close source record"
        tabIndex={-1}
        onClick={() => router.push(closeHref, { scroll: false })}
        className="enter-fade fixed inset-0 z-40 bg-[var(--overlay)] lg:hidden"
      />
      <section
        ref={ref}
        tabIndex={-1}
        aria-label={title}
        className="enter-panel fixed inset-x-0 bottom-0 top-14 z-40 flex flex-col overflow-hidden rounded-t-2xl border border-line bg-surface shadow-e3 outline-none md:left-auto md:w-[min(560px,92vw)] md:rounded-none md:rounded-l-2xl lg:sticky lg:top-20 lg:z-0 lg:h-[calc(100dvh-6rem)] lg:w-auto lg:rounded-xl lg:shadow-e2"
      >
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-muted">Source record</p>
          <button type="button" className="btn btn-ghost w-11 px-0" aria-label="Close source record" onClick={() => router.push(closeHref, { scroll: false })}>
            <IconClose size={20} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
      </section>
    </>
  );
}
