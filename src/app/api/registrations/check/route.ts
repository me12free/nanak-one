import { RegistrationCheckInput } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseBody } from '@/lib/http/route';
import { checkRegistration } from '@/lib/services/registration';

export const POST = handle(async (req) => {
  const s = await guard('patient.search');
  const input = await parseBody(req, RegistrationCheckInput);
  return json(await checkRegistration(s, input));
});
