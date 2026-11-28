"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { IconCheck, IconClose, IconInfo, IconAlertTriangle } from "@/components/icons";

type Tone = "info" | "success" | "error";
export interface ToastInput {
  message: string;
  tone?: Tone;
  action?: { label: string; onClick: () => void };
  durationMs?: number;
}
interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<{ push: (t: ToastInput) => number; dismiss: (id: number) => void } | null>(null);

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast outside ToastProvider");
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    setItems((xs) => [...xs.slice(-2), { ...t, id }]);
    return id;
  }, []);
  const value = useMemo(() => ({ push, dismiss }), [push, dismiss]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className="pointer-events-none fixed inset-x-0 bottom-[76px] z-50 flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6"
      >
        {items.map((t) => (
          <Toast key={t.id} item={t} onDone={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ item, onDone }: { item: ToastItem; onDone: () => void }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.durationMs ?? 10000);
  const started = useRef(0);
  useEffect(() => {
    if (paused) return;
    started.current = Date.now();
    const t = setTimeout(onDone, remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current -= Date.now() - started.current;
    };
  }, [paused, onDone]);
  const tone = item.tone ?? "info";
  const Icon = tone === "success" ? IconCheck : tone === "error" ? IconAlertTriangle : IconInfo;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="enter-up pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-lg border border-white/10 bg-[#0F172A] py-1.5 pl-3.5 pr-1.5 text-white shadow-e3"
    >
      <span className={`grid size-6 flex-none place-items-center rounded-full ${tone === "error" ? "bg-[#B91C1C]" : tone === "success" ? "bg-[#15803D]" : "bg-white/15"}`}>
        <Icon size={14} />
      </span>
      <p className="min-w-0 flex-1 py-1.5 text-[0.875rem] leading-snug">{item.message}</p>
      {item.action && (
        <button
          type="button"
          className="min-h-9 rounded-md px-3 text-[0.8125rem] font-medium text-[#A9BBFF] hover:bg-white/10 max-md:min-h-11"
          onClick={() => {
            item.action?.onClick();
            onDone();
          }}
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss"
        className="grid size-9 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white max-md:size-11"
        onClick={onDone}
      >
        <IconClose size={16} />
      </button>
    </div>
  );
}
