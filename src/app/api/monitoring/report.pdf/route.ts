import { guard } from '@/lib/rbac';
import { handle, parseQuery } from '@/lib/http/route';
import { BRAND } from '@/lib/brand';
import { MonitoringFilters } from '@/lib/monitoring/model';
import { renderReport } from '@/lib/monitoring/pdf';
import { cachedInsights, csvInput, getMonitoring } from '@/lib/services/monitoring';
import { flowStats } from '@/lib/services/visits';

export const runtime = 'nodejs';

const ROLE_LABEL: Record<string, string> = {
  doctor: 'Doctor',
  records_clerk: 'Records clerk',
  admin: 'Administrator',
  auditor: 'Auditor',
  nurse: 'Nurse',
  lab: 'Laboratory',
  pharmacist: 'Pharmacist',
};

export const GET = handle(async (req) => {
  const s = await guard('monitoring.view');
  const view = await getMonitoring(s, parseQuery(req, MonitoringFilters), {
    audit: 'export',
    format: 'pdf',
  });
  const pdf = await renderReport({
    ...csvInput(view),
    hospital: 'Guru Nanak Ramgarhia Sikh Hospital',
    product: BRAND.name,
    generatedByRole: ROLE_LABEL[s.role] ?? 'Staff',
    demoMode: true,
    journey: view.journey,
    flow: await flowStats(s, { from: view.range.from, to: view.range.to }).catch(() => null),
    insights: cachedInsights(view.query),
  });
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="monitoring_report_${view.range.from}_${view.range.to}.pdf"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
