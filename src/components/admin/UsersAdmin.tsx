"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { ROLES, type Role, type UserSummary } from "@/lib/contracts";
import { api } from "@/components/api";
import { useToast } from "@/components/ui/Toast";
import { Dialog } from "@/components/ui/Dialog";
import { ROLE_LABEL, fmtDateTime } from "@/components/format";

export function UsersAdmin({ users, selfId }: { users: UserSummary[]; selfId: string }) {
  const [createOpen, setCreateOpen] = useState(false);
  const [edit, setEdit] = useState<UserSummary | null>(null);
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="tabular text-[0.8125rem] text-muted">
          {users.length} staff {users.length === 1 ? "account" : "accounts"}, {users.filter((u) => u.active).length} active
        </p>
        <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
          Add staff member
        </button>
      </div>
      <ul className="card divide-y divide-[var(--border)] overflow-hidden">
        {users.map((u) => {
          const locked = u.lockedUntil && new Date(u.lockedUntil).getTime() > Date.now();
          return (
            <li key={u.id} className="flex flex-col gap-2 px-4 py-2.5 transition-colors duration-150 hover:bg-surface-2/50 sm:flex-row sm:items-center">
              <span aria-hidden="true" className="hidden size-8 flex-none place-items-center rounded-full bg-primary-soft text-[0.6875rem] font-bold text-primary sm:grid">
                {u.displayName.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {u.displayName} {u.id === selfId && <span className="text-[0.75rem] font-normal text-muted">(you)</span>}
                </p>
                <p className="text-[0.75rem] text-muted">
                  <span className="font-mono">{u.username}</span>
                </p>
              </div>
              <span className="sm:w-40"><span className="pill pill-neutral">{ROLE_LABEL[u.role] ?? u.role}</span></span>
              <p className="flex flex-wrap gap-1.5 sm:w-56 sm:justify-end">
                {u.active && !locked && <span className="pill pill-success">Active</span>}
                {!u.active && <span className="pill pill-neutral">Inactive</span>}
                {locked && <span className="pill pill-danger">Locked until {fmtDateTime(u.lockedUntil)}</span>}
                {u.mustChangePassword && <span className="pill pill-warn">Must change password</span>}
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdit(u)}>
                Edit
              </button>
            </li>
          );
        })}
      </ul>
      <UserDialog open={createOpen} onClose={() => setCreateOpen(false)} />
      {edit && <UserDialog key={edit.id} open user={edit} isSelf={edit.id === selfId} onClose={() => setEdit(null)} />}
    </>
  );
}

function UserDialog({ open, onClose, user, isSelf = false }: { open: boolean; onClose: () => void; user?: UserSummary; isSelf?: boolean }) {
  const [username, setUsername] = useState(user?.username ?? "");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "nurse");
  const [active, setActive] = useState(user?.active ?? true);
  const [password, setPassword] = useState("");
  const [unlock, setUnlock] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const router = useRouter();
  const id = useId();
  const locked = !!(user?.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now());

  async function save() {
    setError(null);
    if (!user && (!/^[a-z0-9._-]{3,40}$/.test(username.trim().toLowerCase()) || displayName.trim().length < 2 || password.length < 12)) {
      setError("Staff ID needs 3 to 40 letters, numbers or . _ -, a name, and a password of at least 12 characters.");
      return;
    }
    if (user && password && password.length < 12) {
      setError("A new password needs at least 12 characters.");
      return;
    }
    setBusy(true);
    const res = user
      ? await api(`/api/users/${user.id}`, {
          method: "PATCH",
          body: {
            ...(displayName.trim() !== user.displayName ? { displayName: displayName.trim() } : {}),
            ...(role !== user.role ? { role } : {}),
            ...(active !== user.active ? { active } : {}),
            ...(password ? { password } : {}),
            ...(unlock ? { unlock: true } : {}),
          },
        })
      : await api(`/api/users`, { body: { username: username.trim().toLowerCase(), displayName: displayName.trim(), role, password } });
    setBusy(false);
    if (res.ok) {
      toast.push({ tone: "success", message: user ? "Staff member updated." : "Staff member added. They must change the password at first sign-in." });
      onClose();
      router.refresh();
    } else setError(res.status === 409 ? "That staff ID is already used." : res.message);
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={user ? `Edit ${user.displayName}` : "Add staff member"}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {!user && (
          <div>
            <label htmlFor={`${id}-u`} className="label">
              Staff ID
            </label>
            <input id={`${id}-u`} className="input font-mono" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" />
          </div>
        )}
        <div>
          <label htmlFor={`${id}-n`} className="label">
            Name
          </label>
          <input id={`${id}-n`} className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="off" />
        </div>
        <div>
          <label htmlFor={`${id}-r`} className="label">
            Role
          </label>
          <select id={`${id}-r`} className="select" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-p`} className="label">
            {user ? "New password (leave empty to keep)" : "First password"}
          </label>
          <input id={`${id}-p`} type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          <p className="hint mt-1">At least 12 characters.</p>
        </div>
        {user && !isSelf && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Account active
          </label>
        )}
        {user && locked && (
          <label className="flex min-h-11 cursor-pointer items-center gap-2.5">
            <input type="checkbox" className="size-5 accent-[var(--primary)]" checked={unlock} onChange={(e) => setUnlock(e.target.checked)} />
            Unlock the account now
          </label>
        )}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
