import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, db } from '../src/lib/db/client';
import type { Session } from '../src/lib/auth/types';
import { runBackgroundSweep } from '../src/lib/services/sweep';
import { listWards } from '../src/lib/services/wards';
import { getImpact } from '../src/lib/services/impact';

async function session(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`
    SELECT id, role, display_name FROM users WHERE username = ${username}`;
  if (!u) throw new Error(`Demo user ${username} is missing; run the seed first.`);
  return { sessionId: 'demo', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 60_000), requestId: 'demo', ip: null };
}

async function main() {
  const env = checkEnvOrExit();
  const t0 = Date.now();
  await runBackgroundSweep();
  const sql = db();
  const nurse = await session('nurse.demo');
  const doctor = await session('doctor.demo');
  const wards = await listWards(nurse);
  const impact = await getImpact(doctor, {});
  const [c] = await sql<{ patients: number; records: number; confirmed: number; candidates: number; orders: number; unresolved: number; tickets: number }[]>`
    SELECT (SELECT count(*)::int FROM patients) AS patients, (SELECT count(*)::int FROM source_records) AS records,
      (SELECT count(*)::int FROM record_links WHERE status = 'confirmed') AS confirmed,
      (SELECT count(*)::int FROM record_links l WHERE status = 'candidate'
         AND NOT EXISTS (SELECT 1 FROM record_links x WHERE x.source_record_id = l.source_record_id AND x.status = 'confirmed')) AS candidates,
      (SELECT count(*)::int FROM orders WHERE status = 'active') AS orders,
      (SELECT count(*)::int FROM orders WHERE patient_id IS NULL) AS unresolved,
      (SELECT count(*)::int FROM queue_tickets WHERE service_day = current_date) AS tickets`;
  const line = (k: string, v: string | number) => console.info(`  ${k.padEnd(34)} ${v}`);
  console.info('\nRightRecord demo data (synthetic, fictional)\n');
  line('Patients / source records', `${c.patients} / ${c.records}`);
  line('Confirmed links / waiting for review', `${c.confirmed} / ${c.candidates}`);
  line('Active orders / identity unresolved', `${c.orders} / ${c.unresolved}`);
  line("Today's queue tickets", c.tickets);
  for (const w of wards) line(`Ward ${w.code}`, `${w.occupiedBeds} beds, ${w.alertCount} name alerts, ${w.dueOrders} orders due`);
  line('Possible duplicate registrations', impact.duplicates.pending);
  line('Open consistency flags', impact.consistency.open);
  for (const r of impact.dataQuality.flagsByRule) line(`  ${r.ruleCode}`, r.count);
  if (impact.matcherEval) {
    console.info('\n  Latest evaluation');
    for (const m of impact.matcherEval.metrics)
      line(`  ${m.name}`, [m.precision !== null ? `P ${m.precision}` : '', m.recall !== null ? `R ${m.recall}` : '', m.hitRate !== null ? `hit ${m.hitRate}` : ''].filter(Boolean).join('  '));
  }
  console.info(`\n  AI features: ${env.aiEnabled ? 'on (pseudonymised, optional)' : 'off: every safety check runs offline'}`);
  console.info(`  Open ${env.appBaseUrl} and sign in as nurse.demo, doctor.demo, clerk.demo, lab.demo, admin.demo or auditor.demo.`);
  console.info(`  Sweep and summary took ${Date.now() - t0} ms.\n`);
}

main()
  .catch((err: unknown) => {
    const e = err as { name?: string; message?: string };
    console.error(`Demo summary failed: ${e?.name ?? 'Error'} ${e?.message ?? ''}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
