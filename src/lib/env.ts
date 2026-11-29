import { z } from 'zod';

const PLACEHOLDER = /replace_me|changeme|example/i;

const key32 = z.string().refine((v) => {
  try {
    return Buffer.from(v, 'base64').length === 32 && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
  } catch {
    return false;
  }
});

const bool = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? def : v === 'true' || v === '1'));

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  POSTGRES_PASSWORD: z.string().min(16),
  APP_DB_PASSWORD: z.string().min(16),
  DATABASE_URL: z.string().optional(),
  DATABASE_OWNER_URL: z.string().optional(),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().optional(),
  DEV_DB_PORT: z.coerce.number().int().default(55440),
  DB_NAME: z.string().default('rightrecord'),
  DATA_ENC_KEY: key32,
  BLIND_INDEX_KEY: key32,
  WRISTBAND_KEY: key32.optional(),
  APP_BASE_URL: z.url().optional(),
  AI_ENABLED: bool(false),
  ANTHROPIC_API_KEY: z.string().optional().default(''),
  CLAUDE_MODEL: z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5']).default('claude-haiku-5-5'),
  SEED_DEMO: bool(false),
  SEED_USER_PASSWORD: z.string().optional().default(''),
  COOKIE_SECURE: bool(true),
  HMIS_HOOK_ENABLED: bool(false),
  HMIS_HOOK_SECRET: z.string().optional().default(''),
  SMS_PROVIDER: z.enum(['dev_outbox', 'africastalking']).default('dev_outbox'),
  AT_API_KEY: z.string().optional().default(''),
  AT_USERNAME: z.string().optional().default(''),
  AT_SENDER_ID: z.string().max(11).optional().default(''),
});

export interface Env {
  nodeEnv: 'development' | 'production' | 'test';
  databaseUrl: string;
  databaseOwnerUrl: string;
  appDbPassword: string;
  dataEncKey: Buffer;
  blindIndexKey: Buffer;
  /** Null only in development until the key is added; production refuses to start without it. */
  wristbandKey: Buffer | null;
  appBaseUrl: string;
  appOrigin: string;
  aiEnabled: boolean;
  anthropicApiKey: string;
  claudeModel: 'claude-haiku-5-5' | 'claude-sonnet-5-5';
  seedDemo: boolean;
  seedUserPassword: string;
  cookieSecure: boolean;
  hmisHookEnabled: boolean;
  hmisHookSecret: string;
  sms: { provider: 'dev_outbox' | 'africastalking'; atApiKey: string; atUsername: string; atSenderId: string };
}

export class EnvError extends Error {
  constructor(public readonly vars: string[]) {
    super(vars.map((v) => `FATAL: ${v} invalid`).join('\n'));
  }
}

const CHECKED_FOR_PLACEHOLDERS = [
  'POSTGRES_PASSWORD',
  'APP_DB_PASSWORD',
  'DATA_ENC_KEY',
  'BLIND_INDEX_KEY',
  'WRISTBAND_KEY',
  'APP_BASE_URL',
  'ANTHROPIC_API_KEY',
  'SEED_USER_PASSWORD',
  'HMIS_HOOK_SECRET',
] as const;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const bad = new Set<string>();
  const parsed = Schema.safeParse(source);
  if (!parsed.success) for (const issue of parsed.error.issues) bad.add(String(issue.path[0] ?? 'ENV'));
  for (const name of CHECKED_FOR_PLACEHOLDERS) {
    const v = source[name];
    if (v && PLACEHOLDER.test(v)) bad.add(name);
  }
  if (source.DATA_ENC_KEY && source.DATA_ENC_KEY === source.BLIND_INDEX_KEY) bad.add('BLIND_INDEX_KEY');
  if (source.WRISTBAND_KEY && [source.DATA_ENC_KEY, source.BLIND_INDEX_KEY].includes(source.WRISTBAND_KEY)) bad.add('WRISTBAND_KEY');
  if (source.POSTGRES_PASSWORD && source.POSTGRES_PASSWORD === source.APP_DB_PASSWORD) bad.add('APP_DB_PASSWORD');
  if (parsed.success) {
    const e = parsed.data;
    if (e.AI_ENABLED && !e.ANTHROPIC_API_KEY) bad.add('ANTHROPIC_API_KEY');
    if (e.SEED_DEMO && e.SEED_USER_PASSWORD.length < 12) bad.add('SEED_USER_PASSWORD');
    if (e.NODE_ENV === 'production' && !e.APP_BASE_URL) bad.add('APP_BASE_URL');
    if (e.NODE_ENV === 'production' && !e.WRISTBAND_KEY) bad.add('WRISTBAND_KEY');
    if (e.HMIS_HOOK_ENABLED && e.HMIS_HOOK_SECRET.length < 32) bad.add('HMIS_HOOK_SECRET');
    // Checked only when enabled, so the placeholders in .env.example never block the demo outbox.
    if (e.SMS_PROVIDER === 'africastalking' && (e.AT_API_KEY.length < 20 || PLACEHOLDER.test(e.AT_API_KEY))) bad.add('AT_API_KEY');
    if (e.SMS_PROVIDER === 'africastalking' && (!e.AT_USERNAME || PLACEHOLDER.test(e.AT_USERNAME))) bad.add('AT_USERNAME');
    // The demo outbox shows codes on screen; a real deployment must deliver them by SMS.
    if (e.SMS_PROVIDER === 'dev_outbox' && e.NODE_ENV === 'production' && !e.SEED_DEMO) bad.add('SMS_PROVIDER');
    if (e.AT_API_KEY && [e.POSTGRES_PASSWORD, e.APP_DB_PASSWORD, e.DATA_ENC_KEY, e.BLIND_INDEX_KEY, e.HMIS_HOOK_SECRET].includes(e.AT_API_KEY)) bad.add('AT_API_KEY');
    if (e.HMIS_HOOK_SECRET && [e.POSTGRES_PASSWORD, e.APP_DB_PASSWORD, e.DATA_ENC_KEY, e.BLIND_INDEX_KEY].includes(e.HMIS_HOOK_SECRET)) bad.add('HMIS_HOOK_SECRET');
  }
  if (bad.size > 0 || !parsed.success) throw new EnvError([...bad].sort());

  const e = parsed.data;
  const port = e.DB_PORT ?? e.DEV_DB_PORT;
  const url = (user: string, pw: string) =>
    `postgres://${user}:${encodeURIComponent(pw)}@${e.DB_HOST}:${port}/${e.DB_NAME}`;
  const appBaseUrl = (e.APP_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
  return {
    nodeEnv: e.NODE_ENV,
    databaseUrl: e.DATABASE_URL ?? url('rr_app', e.APP_DB_PASSWORD),
    databaseOwnerUrl: e.DATABASE_OWNER_URL ?? url('rr', e.POSTGRES_PASSWORD),
    appDbPassword: e.APP_DB_PASSWORD,
    dataEncKey: Buffer.from(e.DATA_ENC_KEY, 'base64'),
    blindIndexKey: Buffer.from(e.BLIND_INDEX_KEY, 'base64'),
    wristbandKey: e.WRISTBAND_KEY ? Buffer.from(e.WRISTBAND_KEY, 'base64') : null,
    appBaseUrl,
    appOrigin: new URL(appBaseUrl).origin,
    aiEnabled: e.AI_ENABLED,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    claudeModel: e.CLAUDE_MODEL,
    seedDemo: e.SEED_DEMO,
    seedUserPassword: e.SEED_USER_PASSWORD,
    cookieSecure: e.COOKIE_SECURE,
    hmisHookEnabled: e.HMIS_HOOK_ENABLED,
    hmisHookSecret: e.HMIS_HOOK_SECRET,
    sms: { provider: e.SMS_PROVIDER, atApiKey: e.AT_API_KEY, atUsername: e.AT_USERNAME, atSenderId: e.AT_SENDER_ID },
  };
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}

/** Startup refusal: logs variable names only, never values, then exits 1. */
export function checkEnvOrExit(): Env {
  try {
    return env();
  } catch (err) {
    if (err instanceof EnvError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}
