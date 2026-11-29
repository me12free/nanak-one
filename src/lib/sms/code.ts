import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { phoneCodeKey } from '@/lib/crypto';
import { POLICY } from '@/lib/identity/policy';
import { BRAND } from '@/lib/brand';

const RULES = POLICY.smsCode;

export const maskLast4 = (digits: string) => `****${digits.slice(-4)}`;

export function hashCode(codeId: string, code: string): Buffer {
  return createHmac('sha256', phoneCodeKey()).update(`${codeId}:${code}`).digest();
}

export function codesMatch(stored: Buffer, codeId: string, entered: string): boolean {
  const normalized = entered.replace(/\D/g, '');
  const candidate = hashCode(codeId, normalized.length === RULES.digits ? normalized : 'x');
  return stored.length === candidate.length && timingSafeEqual(stored, candidate);
}

export function newCode(): string {
  return String(randomInt(0, 10 ** RULES.digits)).padStart(RULES.digits, '0');
}

export function smsText(code: string): string {
  return `${BRAND.name}: your ${BRAND.smsHospital} check code is ${code}. It expires in ${RULES.expiresMinutes} minutes. Do not share it.`;
}

