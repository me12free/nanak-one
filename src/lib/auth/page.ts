import 'server-only';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { Action, SessionUser } from '@/lib/contracts';
import { permissionsFor } from '@/lib/contracts';
import { getSession } from './session';
import type { Session } from './types';

const cachedSession = cache(getSession);

export async function getPageSession(): Promise<{ session: Session; user: SessionUser; permissions: Action[] } | null> {
  const session = await cachedSession();
  if (!session) return null;
  return {
    session,
    user: {
      id: session.userId,
      username: session.username,
      displayName: session.displayName,
      role: session.role,
      mustChangePassword: session.mustChangePassword,
    },
    permissions: permissionsFor(session.role),
  };
}

/** For Server Components and server actions: the session, or a redirect to /login. Services enforce permissions. */
export async function requirePageSession(): Promise<Session> {
  const session = await cachedSession();
  if (!session) redirect('/login');
  return session;
}
