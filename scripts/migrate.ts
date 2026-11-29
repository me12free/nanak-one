import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, ownerDb } from '../src/lib/db/client';

const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? path.join(process.cwd(), 'src/lib/db/migrations');
const APP_ROLE = 'rr_app';

function literal(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

async function main() {
  const env = checkEnvOrExit();
  const sql = ownerDb();
  const reset = process.argv.includes('--reset');

  if (reset) {
    if (env.nodeEnv === 'production' && process.env.ALLOW_RESET !== 'true') {
      console.error('Refusing to reset in production without ALLOW_RESET=true');
      process.exit(1);
    }
    await sql.unsafe('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    console.info('Schema reset.');
  }

  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql<{ name: string }[]>`SELECT name FROM schema_migrations`).map((r) => r.name));
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    const body = await readFile(path.join(MIGRATIONS_DIR, f), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (name) VALUES (${f})`;
    });
    console.info(`Applied ${f}`);
  }

  // The app connects as a separate non-owner role so the audit_log REVOKE below actually binds.
  await sql.begin(async (tx) => {
    const [exists] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_roles WHERE rolname = ${APP_ROLE}`;
    if (!exists.n) await tx.unsafe(`CREATE ROLE ${APP_ROLE} LOGIN`);
    await tx.unsafe(`ALTER ROLE ${APP_ROLE} WITH LOGIN PASSWORD ${literal(env.appDbPassword)}`);
    const dbName = (await tx<{ d: string }[]>`SELECT current_database() AS d`)[0].d;
    await tx.unsafe(`GRANT CONNECT ON DATABASE "${dbName.replace(/"/g, '')}" TO ${APP_ROLE}`);
    await tx.unsafe(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
    await tx.unsafe(`GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`);
    await tx.unsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`);
    await tx.unsafe(`GRANT DELETE ON sessions, login_attempts, patient_guardians, face_templates, sms_outbox TO ${APP_ROLE}`);
    await tx.unsafe(`REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM ${APP_ROLE}`);
    await tx.unsafe(`REVOKE ALL ON schema_migrations FROM ${APP_ROLE}`);
  });
  console.info('Migrations complete.');
}

main()
  .then(() => closeDb())
  .catch(async (err: unknown) => {
    const e = err as { name?: string; message?: string; code?: string };
    console.error(`Migration failed: ${e?.name ?? 'Error'} ${e?.code ?? ''} ${e?.message ?? ''}`);
    await closeDb();
    process.exit(1);
  });
