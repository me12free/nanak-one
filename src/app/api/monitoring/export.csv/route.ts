import { guard } from '@/lib/rbac';
import { handle, parseQuery } from '@/lib/http/route';
import { MonitoringFilters } from '@/lib/monitoring/model';
import { toCsv } from '@/lib/monitoring/csv';
import { csvInput, getMonitoring } from '@/lib/services/monitoring';

export const GET = handle(async (req) => {
  const s = await guard('monitoring.view');
  const view = await getMonitoring(s, parseQuery(req, MonitoringFilters), {
    audit: 'export',
    format: 'csv',
  });
  return new Response(toCsv(csvInput(view)), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="monitoring_${view.range.from}_${view.range.to}.csv"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
