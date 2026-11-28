import { ImportInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { runImport } from '@/lib/services/imports';

export const POST = handle(async (req) => {
  const s = await guard('import.run');
  const input = await parseBody(req, ImportInput, 6 * 1024 * 1024);
  return json(await runImport(s, input));
});
