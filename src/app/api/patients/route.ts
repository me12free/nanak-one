import { PatientSearchQuery } from '@/lib/contracts';
import { guard } from '@/lib/rbac';
import { handle, json, parseQuery } from '@/lib/http/route';
import { searchPatients } from '@/lib/services/patients';

export const GET = handle(async (req) => {
  const s = await guard('patient.search');
  const q = parseQuery(req, PatientSearchQuery);
  return json(await searchPatients(s, q));
});
