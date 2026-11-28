import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = { seedDemo: false, dbCalls: 0 };

vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', () => ({ env: () => ({ seedDemo: state.seedDemo, appOrigin: 'http://localhost:3000' }) }));
vi.mock('@/lib/db/client', () => ({
  db: () => {
    state.dbCalls += 1;
    throw new Error('database must not be reached');
  },
  isStaleTypeCacheError: () => false,
  resetDbPools: async () => undefined,
}));
vi.mock('@/lib/auth/session', () => ({
  createSession: vi.fn(),
  revokeSession: vi.fn(),
  requestMeta: async () => ({ ip: '127.0.0.1', requestId: 'test' }),
  setSessionCookie: vi.fn(),
}));

const { demoLogin } = await import('@/lib/services/auth');
const { POST } = await import('@/app/api/auth/demo-login/route');

beforeEach(() => {
  state.seedDemo = false;
  state.dbCalls = 0;
});

describe('demo sign-in', () => {
  it('does not exist when demo mode is off: the service refuses before touching the database', async () => {
    await expect(demoLogin({ role: 'nurse' }, { ip: '127.0.0.1', requestId: 't' })).rejects.toMatchObject({ status: 404 });
    expect(state.dbCalls).toBe(0);
  });

  it('the route answers 404 when demo mode is off, even for a well-formed same-origin request', async () => {
    const req = new Request('http://localhost:3000/api/auth/demo-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000' },
      body: JSON.stringify({ role: 'nurse' }),
    });
    const res = await POST(req as never, undefined as never);
    expect(res.status).toBe(404);
    expect(state.dbCalls).toBe(0);
  });

  it('the route answers 404 for a malformed body when demo mode is off, so its shape is not revealed', async () => {
    const req = new Request('http://localhost:3000/api/auth/demo-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000' },
      body: JSON.stringify({ role: 'superuser' }),
    });
    const res = await POST(req as never, undefined as never);
    expect(res.status).toBe(404);
  });

  it('rejects roles outside the demo list when demo mode is on', async () => {
    state.seedDemo = true;
    const req = new Request('http://localhost:3000/api/auth/demo-login', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', host: 'localhost:3000' },
      body: JSON.stringify({ role: 'superuser' }),
    });
    const res = await POST(req as never, undefined as never);
    expect(res.status).toBe(400);
    expect(state.dbCalls).toBe(0);
  });
});
