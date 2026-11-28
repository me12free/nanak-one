"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { IconLock, IconSwitch } from "@/components/icons";
import { BRAND } from "@/lib/brand";
import { signOut } from "./signOut";

const IDLE_MS = 3 * 60 * 1000;
const EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

export function IdleLock({ username, displayName, children }: { username: string; displayName: string; children: React.ReactNode }) {
  const [locked, setLocked] = useState(false);
  const last = useRef(Date.now());

  useEffect(() => {
    if (locked) return;
    const bump = () => {
      last.current = Date.now();
    };
    EVENTS.forEach((e) => window.addEventListener(e, bump, { passive: true, capture: true }));
    const timer = setInterval(() => {
      if (Date.now() - last.current >= IDLE_MS) setLocked(true);
    }, 5000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, bump, { capture: true }));
      clearInterval(timer);
    };
  }, [locked]);

  const unlock = useCallback(() => {
    last.current = Date.now();
    setLocked(false);
  }, []);

  if (locked) return <LockScreen username={username} displayName={displayName} onUnlock={unlock} />;
  return <>{children}</>;
}

function LockScreen({ username, displayName, onUnlock }: { username: string; displayName: string; onUnlock: () => void }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pwId = useId();
  const errId = useId();

  useEffect(() => {
    document.title = `Locked | ${BRAND.name}`;
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
        credentials: "same-origin",
      });
      if (res.ok) {
        setPassword("");
        onUnlock();
        router.refresh();
        return;
      }
      setError(res.status === 429 ? "Too many attempts. Wait a minute and try again." : "Password is incorrect.");
    } catch {
      setError("Can't reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="enter-fade card w-full max-w-sm p-6">
        <span className="grid size-12 place-items-center rounded-full bg-primary-tint text-primary">
          <IconLock size={24} />
        </span>
        <h1 className="mt-4 text-xl font-bold">Screen locked</h1>
        <p className="mt-1 text-[0.9375rem] text-muted">Locked after 3 minutes without activity. Patient details are hidden.</p>
        <form method="post" onSubmit={submit} className="mt-5 flex flex-col gap-4" noValidate>
          <div>
            <label htmlFor={pwId} className="label">
              Password for {displayName}
            </label>
            <input
              id={pwId}
              type="password"
              autoComplete="current-password"
              autoFocus
              className="input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errId : undefined}
            />
            {error && (
              <p id={errId} role="alert" className="field-error">
                {error}
              </p>
            )}
          </div>
          <button type="submit" className="btn btn-primary btn-block" disabled={busy || !password}>
            {busy ? "Checking" : `Continue as ${displayName}`}
          </button>
        </form>
        <button type="button" className="btn btn-secondary btn-block mt-3" onClick={() => void signOut("switch")}>
          <IconSwitch size={18} />
          Switch user
        </button>
      </div>
    </main>
  );
}
