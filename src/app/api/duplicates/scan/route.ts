import { EmptyInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { scanDuplicates } from '@/lib/services/duplicates';

export const POST = handle(async (req) => {
  const s = await guard('duplicate.decide');
  await parseBody(req, EmptyInput);
  return json(await scanDuplicates(s));
});
