"use client";

import { useEffect, useId, useRef, useState } from "react";

const DEMO_ROLES = [
  { key: "nurse", id: "nurse.demo", role: "Nurse", what: "Ward board, identity checks, giving orders" },
  { key: "doctor", id: "doctor.demo", role: "Doctor", what: "Patient summary, journey, safety flags" },
  { key: "records_clerk", id: "clerk.demo", role: "Records clerk", what: "Registration, review queue, duplicates" },
  { key: "lab", id: "lab.demo", role: "Lab", what: "Wristband scan, sample collection" },
  { key: "admin", id: "admin.demo", role: "Admin", what: "Users, imports, safety impact" },
  { key: "auditor", id: "auditor.demo", role: "Auditor", what: "Audit log and overrides" },
] as const;

// A 200 alone is not proof of a session: confirm the cookie stuck before leaving, so a failure is never a silent return to this page.
async function sessionKept(): Promise<boolean> {
  try {
    const me = await fetch("/api/me", { credentials: "same-origin", cache: "no-store" });
    return me.ok;
  } catch {
    return false;
  }
}

function failureMessage(status: number): string {
  if (status === 429) return "Too many attempts. Wait a minute and try again.";
  if (status === 423) return "This account is locked for a while. Ask an administrator to unlock it.";
  if (status === 401) return "Staff ID or password is incorrect.";
  if (status === 403) return "This page is out of date. Reload the page and try again.";
  return "Could not sign in, try again.";
}

const NOT_KEPT = "You were signed in, but this browser did not keep the session. Allow cookies for this site and try again.";

export function LoginForm({ next, demo = false }: { next: string; demo?: boolean }) {
  const passwordRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLInputElement>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<{ u: boolean; p: boolean }>({ u: false, p: false });
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState<string | null>(null);
  const [demoNote, setDemoNote] = useState<string | null>(null);
  const demoRef = useRef<HTMLDivElement>(null);
  useEffect(() => setReady(true), []);
  useEffect(() => {
    if (!demoOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (demoRef.current && !demoRef.current.contains(e.target as Node)) setDemoOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setDemoOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [demoOpen]);
  const uId = useId();
  const pId = useId();
  const errId = useId();
  const demoId = useId();

  async function demoSignIn(a: (typeof DEMO_ROLES)[number]) {
    setDemoBusy(a.key);
    setDemoNote(null);
    setError(null);
    try {
      const res = await fetch("/api/auth/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: a.key }),
        credentials: "same-origin",
      });
      if (res.ok) {
        if (await sessionKept()) {
          window.location.replace(next);
          return;
        }
        setDemoNote(NOT_KEPT);
        return;
      }
      if (res.status === 404 || res.status === 405) {
        setUsername(a.id);
        setMissing({ u: false, p: false });
        setDemoNote("One-click demo sign-in is not switched on here. The staff ID is filled in: enter the password.");
        setDemoOpen(false);
        passwordRef.current?.focus();
      } else setDemoNote(failureMessage(res.status));
    } catch {
      setDemoNote("Can't reach the server. Check the connection and try again.");
    } finally {
      setDemoBusy(null);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const m = { u: !username.trim(), p: !password };
    setMissing(m);
    if (m.u || m.p) {
      (m.u ? userRef : passwordRef).current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
        credentials: "same-origin",
      });
      if (res.ok) {
        if (await sessionKept()) {
          window.location.replace(next);
          return;
        }
        setError(NOT_KEPT);
        return;
      }
      if (res.status === 401) setPassword("");
      setError(failureMessage(res.status));
    } catch {
      setError("Can't reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form method="post" onSubmit={submit} noValidate className="flex flex-col gap-4">
        {error && (
          <p id={errId} role="alert" className="enter-fade rounded-md border border-danger/40 bg-danger-bg px-3 py-2.5 text-[0.875rem] font-medium text-danger-text">
            {error}
          </p>
        )}
        <div>
          <label htmlFor={uId} className="label">
            Staff ID
          </label>
          <input
            id={uId}
            ref={userRef}
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            className="input"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (missing.u) setMissing({ ...missing, u: false });
            }}
            aria-invalid={error || missing.u ? true : undefined}
            aria-describedby={error ? errId : missing.u ? `${uId}-m` : undefined}
          />
          {missing.u && (
            <p id={`${uId}-m`} className="field-error">
              Enter your staff ID.
            </p>
          )}
        </div>
        <div>
          <label htmlFor={pId} className="label">
            Password
          </label>
          <input
            id={pId}
            ref={passwordRef}
            name="password"
            type="password"
            autoComplete="current-password"
            className="input"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (missing.p) setMissing({ ...missing, p: false });
            }}
            aria-invalid={error || missing.p ? true : undefined}
            aria-describedby={error ? errId : missing.p ? `${pId}-m` : undefined}
          />
          {missing.p && (
            <p id={`${pId}-m`} className="field-error">
              Enter your password.
            </p>
          )}
        </div>
        <button type="submit" className="btn btn-primary btn-block mt-2 h-11" disabled={busy || !ready}>
          {busy ? "Signing in" : "Sign in"}
        </button>
      </form>
      {demo && (
        <div ref={demoRef} className="relative mt-4">
          <button
            type="button"
            aria-expanded={demoOpen}
            aria-controls={demoId}
            onClick={() => setDemoOpen(!demoOpen)}
            className="min-h-9 rounded-md px-1 text-[0.8125rem] font-medium text-primary underline-offset-4 hover:underline max-md:min-h-11"
          >
            Demo access
          </button>
          {demoNote && !demoOpen && (
            <p role="status" className="enter-fade mt-1 text-[0.75rem] text-muted">
              {demoNote}
            </p>
          )}
          {demoOpen && (
            <div id={demoId} role="group" aria-label="Demo roles" className="enter-fade absolute bottom-full left-0 z-20 mb-1.5 w-full rounded-lg border border-line bg-surface p-1.5 shadow-e3 sm:bottom-auto sm:top-full sm:mb-0 sm:mt-1.5">
              <p className="px-2 pb-1.5 pt-1 text-[0.75rem] text-muted">Sign in as a demo role. Every patient is fictional.</p>
              <ul className="grid gap-0.5">
                {DEMO_ROLES.map((a) => (
                  <li key={a.key}>
                    <button
                      type="button"
                      disabled={demoBusy !== null}
                      aria-busy={demoBusy === a.key}
                      onClick={() => void demoSignIn(a)}
                      className="group flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors duration-150 hover:bg-primary-tint disabled:cursor-wait disabled:opacity-60"
                    >
                      <span aria-hidden="true" className="grid size-8 flex-none place-items-center rounded-full bg-surface-2 text-[0.6875rem] font-bold text-muted transition-colors duration-150 group-hover:bg-primary group-hover:text-on-primary">
                        {a.role.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[0.8125rem] font-medium">{a.role}</span>
                        <span className="block truncate text-[0.75rem] text-muted">{a.what}</span>
                      </span>
                      <span className="flex-none text-[0.75rem] text-primary opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                        {demoBusy === a.key ? "Signing in" : "Sign in"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </>
  );
}
