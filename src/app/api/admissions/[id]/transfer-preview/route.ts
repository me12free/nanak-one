import { z } from 'zod';
import { IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseParams, parseQuery } from '@/lib/http/route';
import { previewTransfer } from '@/lib/services/patientFlow';

const Query = z.object({ toWardId: z.string().uuid() });

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('admission.transfer');
  const { id } = await parseParams(ctx.params, IdParams);
  return json(await previewTransfer(s, id, parseQuery(req, Query).toWardId));
});
