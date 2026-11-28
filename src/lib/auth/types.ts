import type { Role } from '@/lib/contracts';

export interface Session {
  /** sha256(token) hex; the raw token only lives in the cookie */
  sessionId: string;
  userId: string;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
  expiresAt: Date;
  requestId: string;
  ip: string | null;
}
