import { hash, verify } from '@node-rs/argon2';

const OPTS = { algorithm: 2 /* Argon2id; the const enum is unusable under isolatedModules */, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTS);
}

let dummy: Promise<string> | undefined;

/** Always runs one argon2 verify, so unknown users take as long as wrong passwords. */
export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  if (!stored) {
    dummy ??= hashPassword('not-a-real-password-for-timing');
    await verify(await dummy, password).catch(() => false);
    return false;
  }
  return verify(stored, password).catch(() => false);
}
