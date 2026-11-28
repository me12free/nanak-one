import { cookies, headers } from 'next/headers';
import type { Role } from '@/lib/contracts';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { randomToken, sha256 } from '@/lib/crypto';
import type { Session } from './types';

export const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const IDLE_MS = 30 * 60 * 1000;

export function cookieName(): string {
  return env().cookieSecure ? '__Host-rr_session' : 'rr_session';
}

export async function requestMeta(): Promise<{ requestId: string; ip: string | null }> {
  const h = await headers();
  const fwd = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  return { requestId: h.get('x-request-id') ?? randomToken(8), ip: fwd || h.get('x-real-ip') || null };
}

export async function createSession(userId: string, ip: string | null): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + ABSOLUTE_MS);
  await db()`INSERT INTO sessions (id, user_id, ip, expires_at) VALUES (${sha256(token)}, ${userId}, ${ip}, ${expiresAt})`;
  return { token, expiresAt };
}

export async function setSessionCookie(token: string, expiresAt: Date): Promise<void> {
  const jar = await cookies();
  jar.set(cookieName(), token, { httpOnly: true, secure: env().cookieSecure, sameSite: 'lax', path: '/', expires: expiresAt });
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(cookieName());
}

export async function readSessionToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(cookieName())?.value ?? null;
}

export async function getSession(): Promise<Session | null> {
  const token = await readSessionToken();
  if (!token || token.length > 100) return null;
  const id = sha256(token);
  const rows = await db()<
    { user_id: string; username: string; display_name: string; role: Role; must_change_password: boolean; expires_at: Date; last_seen_at: Date }[]
  >`SELECT s.user_id, u.username, u.display_name, u.role, u.must_change_password, s.expires_at, s.last_seen_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ${id} AND u.active AND s.expires_at > now() AND s.last_seen_at > now() - ${`${IDLE_MS / 1000} seconds`}::interval`;
  const r = rows[0];
  if (!r) return null;
  if (Date.now() - r.last_seen_at.getTime() > 60_000) {
    await db()`UPDATE sessions SET last_seen_at = now() WHERE id = ${id}`;
  }
  const meta = await requestMeta();
  return {
    sessionId: id.toString('hex'),
    userId: r.user_id,
    username: r.username,
    displayName: r.display_name,
    role: r.role,
    mustChangePassword: r.must_change_password,
    expiresAt: r.expires_at,
    requestId: meta.requestId,
    ip: meta.ip,
  };
}

export async function revokeSession(sessionIdHex: string): Promise<void> {
  await db()`DELETE FROM sessions WHERE id = ${Buffer.from(sessionIdHex, 'hex')}`;
}
