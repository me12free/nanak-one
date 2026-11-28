import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const API = path.join(process.cwd(), 'src/app/api');
// auth/demo-login signs in a seeded demo account and is 404 unless SEED_DEMO is on (tests/unit/demo-login.test.ts).
const PUBLIC = new Set(['auth/login', 'auth/demo-login', 'health']);
// Service-to-service routes: no user session, each with its own signature guard.
const SERVICE = new Map([['hmis/events', /\bguardHmisHook\(/]]);

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) return routes(p);
    return f === 'route.ts' ? [p] : [];
  });
}

const files = routes(API).map((p) => ({
  rel: path.relative(API, path.dirname(p)).split(path.sep).join('/'),
  src: readFileSync(p, 'utf8'),
}));

const exported = (src: string) => [...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);

describe('API route inventory', () => {
  it('finds the route files', () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it('every non-public handler calls guard() once per exported method', () => {
    const offenders = files
      .filter((f) => !PUBLIC.has(f.rel) && !SERVICE.has(f.rel))
      .filter((f) => (f.src.match(/\bguard\(/g) ?? []).length < exported(f.src).length)
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('every mutating handler checks origin via parseBody or assertMutationOrigin', () => {
    const offenders = files
      .filter((f) => exported(f.src).some((m) => m !== 'GET') && !SERVICE.has(f.rel))
      .filter((f) => !/\bparseBody\(|\bassertMutationOrigin\(/.test(f.src))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('every handler is wrapped by handle()', () => {
    const offenders = files.filter((f) => exported(f.src).length !== (f.src.match(/= handle\(/g) ?? []).length).map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('the public allow-list is exactly login and health', () => {
    const unguarded = files.filter((f) => !/\bguard\(/.test(f.src) && !SERVICE.has(f.rel)).map((f) => f.rel).sort();
    expect(unguarded).toEqual([...PUBLIC].sort());
  });

  it('service routes call their own signature guard before anything else', () => {
    for (const [rel, re] of SERVICE) {
      const f = files.find((x) => x.rel === rel);
      expect(f, rel).toBeDefined();
      const body = f!.src.slice(f!.src.indexOf('handle('));
      expect(re.test(body)).toBe(true);
      expect(body.search(re)).toBeLessThan(body.search(/\bhandleHmisEvent\(/));
    }
  });
});
