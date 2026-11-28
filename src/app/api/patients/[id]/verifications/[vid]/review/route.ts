import { VerificationParams } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { assertMutationOrigin, handle, json, parseParams } from '@/lib/http/route';
import { reviewVerificationEvent } from '@/lib/services/verificationReview';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string; vid: string }> }) => {
  const s = await guard('identity.verify');
  assertMutationOrigin(req);
  const { id, vid } = await parseParams(ctx.params, VerificationParams);
  return json(await reviewVerificationEvent(s, id, vid));
});
