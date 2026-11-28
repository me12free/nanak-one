import { CaseReviewInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { runCaseReview } from '@/lib/services/caseReview';

export const POST = handle(async (req) => {
  const s = await guard('case_review.run');
  const input = await parseBody(req, CaseReviewInput);
  return json(await runCaseReview(s, input));
});
