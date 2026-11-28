import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EnvError, parseEnv } from '@/lib/env';

const k = () => randomBytes(32).toString('base64');
const valid = () => ({
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  APP_DB_PASSWORD: randomBytes(16).toString('hex'),
  DATA_ENC_KEY: k(),
  BLIND_INDEX_KEY: k(),
  APP_BASE_URL: 'http://localhost:3000',
});

function failure(src: Record<string, string | undefined>): EnvError {
  try {
    parseEnv(src);
  } catch (e) {
    if (e instanceof EnvError) return e;
    throw e;
  }
  throw new Error('expected EnvError');
}

describe('parseEnv', () => {
  it('accepts a valid environment and derives URLs', () => {
    const e = parseEnv(valid());
    expect(e.dataEncKey.length).toBe(32);
    expect(e.aiEnabled).toBe(false);
    expect(e.cookieSecure).toBe(true);
    expect(e.databaseUrl).toMatch(/^postgres:\/\/rr_app:[0-9a-f]+@127\.0\.0\.1:55440\/rightrecord$/);
    expect(e.appOrigin).toBe('http://localhost:3000');
  });

  const cases: [string, Record<string, string | undefined>, string][] = [
    ['missing key', { DATA_ENC_KEY: undefined }, 'DATA_ENC_KEY'],
    ['31-byte key', { BLIND_INDEX_KEY: randomBytes(31).toString('base64') }, 'BLIND_INDEX_KEY'],
    ['placeholder', { APP_DB_PASSWORD: 'REPLACE_ME_app_db_password' }, 'APP_DB_PASSWORD'],
    ['changeme', { POSTGRES_PASSWORD: 'changeme-changeme-123' }, 'POSTGRES_PASSWORD'],
    ['short db password', { POSTGRES_PASSWORD: 'short-pw' }, 'POSTGRES_PASSWORD'],
    ['AI without key', { AI_ENABLED: 'true' }, 'ANTHROPIC_API_KEY'],
    ['seed without password', { SEED_DEMO: 'true' }, 'SEED_USER_PASSWORD'],
    ['production without base url', { NODE_ENV: 'production', APP_BASE_URL: undefined }, 'APP_BASE_URL'],
    ['production without wristband key', { NODE_ENV: 'production' }, 'WRISTBAND_KEY'],
    ['wristband key placeholder', { WRISTBAND_KEY: 'REPLACE_ME_base64_32_bytes_wristband' }, 'WRISTBAND_KEY'],
    ['short wristband key', { WRISTBAND_KEY: randomBytes(16).toString('base64') }, 'WRISTBAND_KEY'],
  ];

  it.each(cases)('rejects %s', (_name, patch, variable) => {
    const src = { ...valid(), ...patch };
    const err = failure(src);
    expect(err.vars).toContain(variable);
    expect(err.message).toContain(`FATAL: ${variable} invalid`);
    for (const v of Object.values(src)) if (v && v.length > 6) expect(err.message).not.toContain(v);
  });

  it('rejects equal keys', () => {
    const src = valid();
    src.BLIND_INDEX_KEY = src.DATA_ENC_KEY;
    expect(failure(src).vars).toContain('BLIND_INDEX_KEY');
  });

  it('rejects a wristband key reused from another key', () => {
    const src = { ...valid(), WRISTBAND_KEY: '' };
    src.WRISTBAND_KEY = src.DATA_ENC_KEY;
    expect(failure(src).vars).toContain('WRISTBAND_KEY');
  });

  it('decodes a valid wristband key', () => {
    expect(parseEnv({ ...valid(), WRISTBAND_KEY: k() }).wristbandKey?.length).toBe(32);
  });

  it('rejects reusing the owner password for the app role', () => {
    const src = valid();
    src.APP_DB_PASSWORD = src.POSTGRES_PASSWORD;
    expect(failure(src).vars).toContain('APP_DB_PASSWORD');
  });
});
