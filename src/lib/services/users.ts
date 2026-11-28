import type { CreateUserInput, Role, UpdateUserInput, UserSummary } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, isUniqueViolation } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac';
import { hashPassword } from '@/lib/auth/password';
import { HttpError } from '@/lib/http/errors';
import { isoReq, iso, notFound } from './_shared';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
  locked_until: Date | null;
  must_change_password: boolean;
  created_at: Date;
}

function toSummary(r: UserRow): UserSummary {
  return {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    active: r.active,
    lockedUntil: r.locked_until && r.locked_until.getTime() > Date.now() ? iso(r.locked_until) : null,
    mustChangePassword: r.must_change_password,
    createdAt: isoReq(r.created_at),
  };
}

export async function listUsers(s: Session): Promise<UserSummary[]> {
  assertCan(s, 'users.manage');
  const rows = await db()<UserRow[]>`
    SELECT id, username, display_name, role, active, locked_until, must_change_password, created_at
    FROM users ORDER BY username`;
  return rows.map(toSummary);
}

export async function createUser(s: Session, input: CreateUserInput): Promise<UserSummary> {
  assertCan(s, 'users.manage');
  const hash = await hashPassword(input.password);
  try {
    return await db().begin(async (tx) => {
      const [r] = await tx<UserRow[]>`
        INSERT INTO users (username, display_name, role, password_hash, must_change_password)
        VALUES (${input.username}, ${input.displayName}, ${input.role}, ${hash}, true)
        RETURNING id, username, display_name, role, active, locked_until, must_change_password, created_at`;
      await writeAudit(tx, {
        actor: { userId: s.userId, role: s.role, requestId: s.requestId },
        action: 'user.create',
        entityType: 'user',
        entityId: r.id,
        details: { role: r.role },
      });
      return toSummary(r);
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, 'conflict', 'That username is already taken.');
    throw err;
  }
}

export async function updateUser(s: Session, userId: string, input: UpdateUserInput): Promise<UserSummary> {
  assertCan(s, 'users.manage');
  if (userId === s.userId && (input.active === false || (input.role !== undefined && input.role !== s.role))) {
    throw new HttpError(422, 'invalid_state', 'You cannot deactivate or change the role of your own account.');
  }
  const newHash = input.password ? await hashPassword(input.password) : null;
  return db().begin(async (tx) => {
    const [cur] = await tx<UserRow[]>`
      SELECT id, username, display_name, role, active, locked_until, must_change_password, created_at
      FROM users WHERE id = ${userId} FOR UPDATE`;
    if (!cur) notFound('User not found.');
    const changed: string[] = [];
    const displayName = input.displayName ?? cur.display_name;
    if (input.displayName !== undefined && input.displayName !== cur.display_name) changed.push('displayName');
    const role = input.role ?? cur.role;
    if (input.role !== undefined && input.role !== cur.role) changed.push('role');
    const active = input.active ?? cur.active;
    if (input.active !== undefined && input.active !== cur.active) changed.push('active');
    if (newHash) changed.push('password');
    if (input.unlock) changed.push('unlock');

    const [r] = await tx<UserRow[]>`
      UPDATE users SET
        display_name = ${displayName},
        role = ${role},
        active = ${active},
        password_hash = COALESCE(${newHash}, password_hash),
        must_change_password = CASE WHEN ${newHash !== null} THEN true ELSE must_change_password END,
        failed_logins = CASE WHEN ${!!input.unlock} THEN 0 ELSE failed_logins END,
        locked_until = CASE WHEN ${!!input.unlock} THEN NULL ELSE locked_until END
      WHERE id = ${userId}
      RETURNING id, username, display_name, role, active, locked_until, must_change_password, created_at`;
    if (changed.includes('role') || changed.includes('active') || changed.includes('password')) {
      await tx`DELETE FROM sessions WHERE user_id = ${userId}`;
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'user.update',
      entityType: 'user',
      entityId: userId,
      details: { changed },
    });
    return toSummary(r);
  });
}
