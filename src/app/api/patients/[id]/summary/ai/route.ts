import { EmptyInput, IdParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody, parseParams } from '@/lib/http/route';
import { generateAiSummary } from '@/lib/services/summary';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const s = await guard('summary.generate_ai');
  const { id } = await parseParams(ctx.params, IdParams);
  await parseBody(req, EmptyInput);
  return json(await generateAiSummary(s, id));
});
