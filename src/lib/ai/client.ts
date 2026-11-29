import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import type { z } from 'zod';
import { env } from '../env';
import type { AiFallbackReason } from './types';

export const DEFAULT_MODEL = 'claude-haiku-5-5';
export const MAX_TOKENS = 4000;
export const TIMEOUT_MS = 20_000;

export interface AiConfig {
  enabled: boolean;
  apiKey: string;
  model: string;
}

export function aiConfig(): AiConfig {
  const e = env();
  return { enabled: e.aiEnabled && e.anthropicApiKey.length > 0, apiKey: e.anthropicApiKey, model: e.claudeModel || DEFAULT_MODEL };
}

/** The subset of the SDK client this module uses, so tests can supply a fake. */
export interface ParseClient {
  messages: {
    parse: Anthropic['messages']['parse'];
  };
}

let shared: { key: string; client: ParseClient } | null = null;

function sdkClient(cfg: AiConfig): ParseClient {
  if (shared && shared.key === cfg.apiKey) return shared.client;
  const client = new Anthropic({ apiKey: cfg.apiKey, timeout: TIMEOUT_MS, maxRetries: 1 });
  shared = { key: cfg.apiKey, client };
  return client;
}

export interface CallDeps {
  config?: AiConfig;
  client?: ParseClient;
  log?: (entry: AiLogEntry) => void;
}

export interface AiLogEntry {
  requestId: string | null;
  kind: 'summary' | 'explain' | 'case_review' | 'verification_review' | 'insights' | 'note';
  outcome: 'ok' | AiFallbackReason;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** Metadata only: prompts, responses and record content are never logged. */
function defaultLog(entry: AiLogEntry): void {
  console.info(JSON.stringify({ event: 'ai.call', ...entry }));
}

export type CallResult<T> = { ok: true; value: T; model: string } | { ok: false; reason: AiFallbackReason };

function errorReason(err: unknown): AiFallbackReason {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.APIError) return 'error';
  if (err instanceof Error && /timed? ?out|abort/i.test(err.name + err.message)) return 'timeout';
  return 'validation_failed';
}

/**
 * One structured call to Claude. Any failure becomes a fallback reason; the caller then shows
 * the deterministic view. Never throws.
 */
export async function callStructured<S extends z.ZodType>(
  kind: 'summary' | 'explain' | 'case_review' | 'verification_review' | 'insights' | 'note',
  schema: S,
  system: string,
  userContent: string,
  deps: CallDeps = {},
): Promise<CallResult<z.infer<S>>> {
  const cfg = deps.config ?? aiConfig();
  if (!cfg.enabled) return { ok: false, reason: 'disabled' };
  const log = deps.log ?? defaultLog;
  const client = deps.client ?? sdkClient(cfg);
  const started = Date.now();
  const finish = (outcome: AiLogEntry['outcome'], meta: Partial<AiLogEntry> = {}) =>
    log({
      requestId: meta.requestId ?? null,
      kind,
      outcome,
      model: cfg.model,
      latencyMs: Date.now() - started,
      inputTokens: meta.inputTokens ?? null,
      outputTokens: meta.outputTokens ?? null,
    });

  // One retry when the reply was not valid JSON for the schema; anything else falls back at once.
  for (let attempt = 1; ; attempt++) {
    const r = await attemptOnce();
    if (r.ok || r.retryable !== true || attempt >= 2) {
      if (!r.ok) finish(r.reason, r.meta);
      return r.ok ? { ok: true, value: r.value, model: cfg.model } : { ok: false, reason: r.reason };
    }
  }

  async function attemptOnce(): Promise<
    | { ok: true; value: z.infer<S> }
    | { ok: false; reason: AiFallbackReason; retryable: boolean; meta?: Partial<AiLogEntry> }
  > {
    try {
      const res = await client.messages.parse(
        {
          model: cfg.model,
          max_tokens: MAX_TOKENS,
          system,
          messages: [{ role: 'user', content: userContent }],
          output_config: { effort: 'low', format: zodOutputFormat(schema) },
        },
        { timeout: TIMEOUT_MS },
      );
      const meta = {
        requestId: (res as { _request_id?: string | null })._request_id ?? null,
        inputTokens: res.usage?.input_tokens ?? null,
        outputTokens: res.usage?.output_tokens ?? null,
      };
      if (res.stop_reason === 'refusal') return { ok: false, reason: 'refused', retryable: false, meta };
      if (res.stop_reason !== 'end_turn') return { ok: false, reason: 'validation_failed', retryable: false, meta };
      if (res.parsed_output === null || res.parsed_output === undefined) return { ok: false, reason: 'validation_failed', retryable: true, meta };
      finish('ok', meta);
      return { ok: true, value: res.parsed_output as z.infer<S> };
    } catch (err) {
      const reason = errorReason(err);
      return { ok: false, reason, retryable: reason === 'validation_failed' };
    }
  }
}
