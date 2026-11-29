import type { DemoLoginInput, LoginInput, MeOutput, SessionUser } from '@/lib/contracts';
import { permissionsFor, type Role } from '@/lib/contracts';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { HttpError } from '@/lib/http/errors';
import { verifyPassword } from '@/lib/auth/password';
import { createSession, revokeSession } from '@/lib/auth/session';
import type { Session } from '@/lib/auth/types';

export const LOCK_AFTER_FAILURES = 10;
export const LOCK_MINUTES = 15;
export const PER_USER_IP_PER_MINUTE = 5;
export const PER_IP_PER_15_MIN = 30;
export const DEMO_LOGINS_PER_IP_PER_MINUTE = 60;

export async function me(s: Session): Promise<MeOutput> {
  return {
    user: { id: s.userId, username: s.username, displayName: s.displayName, role: s.role, mustChangePassword: s.mustChangePassword },
    permissions: permissionsFor(s.role),
    aiEnabled: env().aiEnabled,
  };
}

const WRONG = 'Wrong username or password.';

export async function login(
  input: LoginInput,
  meta: { ip: string | null; requestId: string },
): Promise<{ user: SessionUser; token: string; expiresAt: Date }> {
  const sql = db();
  const ip = meta.ip ?? 'unknown';
  const [{ n: recent }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM login_attempts
    WHERE username = ${input.username} AND ip = ${ip} AND NOT success AND at > now() - interval '1 minute'`;
  if (recent >= PER_USER_IP_PER_MINUTE) throw new HttpError(429, 'rate_limited');
  if (meta.ip) {
    const [{ n: perIp }] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM login_attempts WHERE ip = ${ip} AND NOT success AND at > now() - interval '15 minutes'`;
    if (perIp >= PER_IP_PER_15_MIN) throw new HttpError(429, 'rate_limited');
  }

  const [u] = await sql<
    { id: string; username: string; display_name: string; role: Role; password_hash: string; locked_until: Date | null; must_change_password: boolean }[]
  >`SELECT id, username, display_name, role, password_hash, locked_until, must_change_password FROM users WHERE username = ${input.username} AND active`;
  const locked = !!u?.locked_until && u.locked_until.getTime() > Date.now();
  const ok = (await verifyPassword(u && !locked ? u.password_hash : null, input.password)) && !!u && !locked;

  if (!ok) {
    await sql.begin(async (tx) => {
      await tx`INSERT INTO login_attempts (username, ip, success) VALUES (${input.username}, ${ip}, false)`;
      if (u && !locked) {
        const [r] = await tx<{ failed_logins: number }[]>`
          UPDATE users SET failed_logins = failed_logins + 1,
            locked_until = CASE WHEN failed_logins + 1 >= ${LOCK_AFTER_FAILURES} THEN now() + ${`${LOCK_MINUTES} minutes`}::interval ELSE locked_until END
          WHERE id = ${u.id} RETURNING failed_logins`;
        await writeAudit(tx, {
          actor: null,
          action: r.failed_logins >= LOCK_AFTER_FAILURES ? 'auth.lockout' : 'auth.login_failed',
          entityType: 'user',
          entityId: u.id,
          requestId: meta.requestId,
          details: { reason: 'bad_password' },
        });
      } else {
        await writeAudit(tx, {
          actor: null,
          action: 'auth.login_failed',
          entityType: 'user',
          entityId: u?.id ?? null,
          requestId: meta.requestId,
          details: { reason: u ? 'locked' : 'unknown_user' },
        });
      }
    });
    throw new HttpError(401, 'unauthenticated', WRONG);
  }

  const created = await createSession(u.id, meta.ip);
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ${u.id}`;
    await tx`INSERT INTO login_attempts (username, ip, success) VALUES (${input.username}, ${ip}, true)`;
    await tx`DELETE FROM login_attempts WHERE at < now() - interval '1 day'`;
    await writeAudit(tx, { actor: { userId: u.id, role: u.role }, action: 'auth.login', entityType: 'user', entityId: u.id, requestId: meta.requestId });
  });
  return {
    user: { id: u.id, username: u.username, displayName: u.display_name, role: u.role, mustChangePassword: u.must_change_password },
    token: created.token,
    expiresAt: created.expiresAt,
  };
}

const DEMO_USERNAME: Record<DemoLoginInput['role'], string> = {
  nurse: 'nurse.demo',
  doctor: 'doctor.demo',
  records_clerk: 'clerk.demo',
  lab: 'lab.demo',
  pharmacist: 'pharmacist.demo',
  admin: 'admin.demo',
  auditor: 'auditor.demo',
};

export function assertDemoLoginEnabled(): void {
  if (!env().seedDemo) throw new HttpError(404, 'not_found');
}

/** One-click sign-in for the seeded demo accounts. Only exists on a demo deployment; the password never leaves the server. */
export async function demoLogin(
  input: DemoLoginInput,
  meta: { ip: string | null; requestId: string },
): Promise<{ user: SessionUser; token: string; expiresAt: Date }> {
  assertDemoLoginEnabled();
  const sql = db();
  const ip = meta.ip ?? 'unknown';
  const username = DEMO_USERNAME[input.role];
  const [{ n: recent }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM login_attempts WHERE ip = ${ip} AND username LIKE '%.demo' AND at > now() - interval '1 minute'`;
  if (recent >= DEMO_LOGINS_PER_IP_PER_MINUTE) throw new HttpError(429, 'rate_limited');

  const [u] = await sql<{ id: string; username: string; display_name: string; role: Role; must_change_password: boolean }[]>`
    SELECT id, username, display_name, role, must_change_password FROM users WHERE username = ${username} AND role = ${input.role} AND active`;
  if (!u) throw new HttpError(404, 'not_found');

  const created = await createSession(u.id, meta.ip);
  await sql.begin(async (tx) => {
    await tx`UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = ${u.id}`;
    await tx`INSERT INTO login_attempts (username, ip, success) VALUES (${username}, ${ip}, true)`;
    await writeAudit(tx, { actor: { userId: u.id, role: u.role }, action: 'auth.demo_login', entityType: 'user', entityId: u.id, requestId: meta.requestId });
  });
  return {
    user: { id: u.id, username: u.username, displayName: u.display_name, role: u.role, mustChangePassword: u.must_change_password },
    token: created.token,
    expiresAt: created.expiresAt,
  };
}

export async function logout(s: Session): Promise<void> {
  await revokeSession(s.sessionId);
  await db().begin((tx) =>
    writeAudit(tx, { actor: { userId: s.userId, role: s.role, requestId: s.requestId }, action: 'auth.logout', entityType: 'session', entityId: null }),
  );
}
