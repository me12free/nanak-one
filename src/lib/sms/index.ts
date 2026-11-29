import { env } from '@/lib/env';
import { encrypt, decryptText } from '@/lib/crypto';
import type { Db, Tx } from '@/lib/db/client';

export interface SmsMessage {
  /** E.164 digits without the plus, for example 2547XXXXXXXX. */
  to: string;
  /** Masked number for display and audit, never the full number. */
  toMasked: string;
  body: string;
  sentBy: string;
}

export interface SmsAdapter {
  readonly name: 'dev_outbox' | 'africastalking';
  /** True when messages are shown on screen instead of being delivered (demo only). */
  readonly showsMessages: boolean;
  send(sql: Db | Tx, msg: SmsMessage): Promise<void>;
}

export const OUTBOX_KEEP_MINUTES = 15;

/** Demo delivery for a closed network: the message is stored encrypted for the sending staff member and purged soon after. */
export class DevOutboxAdapter implements SmsAdapter {
  readonly name = 'dev_outbox' as const;
  readonly showsMessages = true;
  async send(sql: Db | Tx, msg: SmsMessage): Promise<void> {
    await sql`DELETE FROM sms_outbox WHERE created_at < now() - make_interval(mins => ${OUTBOX_KEEP_MINUTES})`;
    await sql`INSERT INTO sms_outbox (sent_by, to_masked, body_enc) VALUES (${msg.sentBy}, ${msg.toMasked}, ${encrypt(msg.body, 'sms')})`;
  }
}

export class SmsDeliveryError extends Error {
  constructor(public readonly status: number) {
    super(`SMS provider rejected the message (${status})`);
  }
}

/** Africa's Talking bulk SMS API. The key is sent only in the apiKey header and never logged. */
export class AfricasTalkingAdapter implements SmsAdapter {
  readonly name = 'africastalking' as const;
  readonly showsMessages = false;
  constructor(
    private readonly username: string,
    private readonly apiKey: string,
    private readonly senderId: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private get endpoint(): string {
    return this.username === 'sandbox'
      ? 'https://api.sandbox.africastalking.com/version1/messaging'
      : 'https://api.africastalking.com/version1/messaging';
  }

  async send(_sql: Db | Tx, msg: SmsMessage): Promise<void> {
    const form = new URLSearchParams({ username: this.username, to: `+${msg.to}`, message: msg.body });
    if (this.senderId) form.set('from', this.senderId);
    const res = await this.fetcher(this.endpoint, {
      method: 'POST',
      headers: { apiKey: this.apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new SmsDeliveryError(res.status);
    const data = (await res.json().catch(() => null)) as { SMSMessageData?: { Recipients?: { statusCode?: number }[] } } | null;
    const code = data?.SMSMessageData?.Recipients?.[0]?.statusCode;
    // 100 = processed, 101 = sent, 102 = queued; anything else means the message will not arrive.
    if (code === undefined || ![100, 101, 102].includes(code)) throw new SmsDeliveryError(code ?? 0);
  }
}

let adapter: SmsAdapter | undefined;

export function smsAdapter(): SmsAdapter {
  if (!adapter) {
    const { sms } = env();
    adapter = sms.provider === 'africastalking' ? new AfricasTalkingAdapter(sms.atUsername, sms.atApiKey, sms.atSenderId) : new DevOutboxAdapter();
  }
  return adapter;
}

export interface OutboxMessage {
  id: string;
  toMasked: string;
  body: string;
  createdAt: string;
}

export async function readOutbox(sql: Db, userId: string): Promise<OutboxMessage[]> {
  await sql`DELETE FROM sms_outbox WHERE created_at < now() - make_interval(mins => ${OUTBOX_KEEP_MINUTES})`;
  const rows = await sql<{ id: string; to_masked: string; body_enc: Buffer; created_at: Date }[]>`
    SELECT id, to_masked, body_enc, created_at FROM sms_outbox WHERE sent_by = ${userId} ORDER BY created_at DESC LIMIT 10`;
  return rows.map((r) => ({ id: r.id, toMasked: r.to_masked, body: decryptText(r.body_enc, 'sms'), createdAt: r.created_at.toISOString() }));
}
