"use client";

import { useEffect, useState } from "react";
import { IconMoon, IconSun } from "@/components/icons";

export type ThemeMode = "light" | "dark";

export function currentTheme(): ThemeMode {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function applyTheme(next: ThemeMode) {
  const root = document.documentElement;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    root.classList.add("theme-anim");
    window.setTimeout(() => root.classList.remove("theme-anim"), 220);
  }
  root.dataset.theme = next;
  document.cookie = `rr_theme=${next}; path=/; max-age=31536000; samesite=lax`;
  window.dispatchEvent(new CustomEvent("rr:theme", { detail: next }));
}

export function useThemeMode(): [ThemeMode, () => void] {
  const [mode, setMode] = useState<ThemeMode>("light");
  useEffect(() => {
    setMode(currentTheme());
    const on = (e: Event) => setMode((e as CustomEvent<ThemeMode>).detail);
    window.addEventListener("rr:theme", on);
    return () => window.removeEventListener("rr:theme", on);
  }, []);
  return [mode, () => applyTheme(mode === "dark" ? "light" : "dark")];
}

export const useTheme = useThemeMode;

export function ThemeToggle({ className = "" }: { className?: string }) {
  const [mode, toggle] = useThemeMode();
  const next: ThemeMode = mode === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      className={`btn btn-ghost size-9 min-h-9 px-0 text-muted hover:text-text max-md:size-11 ${className}`}
      aria-label={`Switch to ${next} mode`}
      title={`Switch to ${next} mode`}
      onClick={toggle}
    >
      {mode === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />}
    </button>
  );
}
