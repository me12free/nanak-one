import { NextResponse, type NextRequest } from 'next/server';

const SESSION_COOKIES = ['__Host-rr_session', 'rr_session'];
const PUBLIC_PAGES = ['/login'];

function csp(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    // wasm-unsafe-eval lets the on-device speech model compile WebAssembly; it does not allow JS eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ''}`,
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}

function sameOrigin(req: NextRequest): boolean {
  const host = req.headers.get('host');
  const src = req.headers.get('origin') ?? req.headers.get('referer');
  if (!src || !host) return false;
  try {
    return new URL(src).host === host;
  } catch {
    return false;
  }
}

function withSecurityHeaders(res: NextResponse, policy: string, requestId: string): NextResponse {
  res.headers.set('Content-Security-Policy', policy);
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', 'no-referrer');
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  res.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  res.headers.set('Cache-Control', 'no-store');
  res.headers.set('X-Request-Id', requestId);
  return res;
}

export function middleware(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const requestId = crypto.randomUUID();
  const policy = csp(nonce, process.env.NODE_ENV === 'development');
  const { pathname, search } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

  // The HMIS hook is service to service and authenticates with an HMAC signature instead of a browser Origin.
  if (isApi && mutating && !pathname.startsWith('/api/hmis/') && !sameOrigin(req)) {
    return withSecurityHeaders(
      NextResponse.json({ error: { code: 'bad_origin', message: 'Request origin not allowed.', requestId } }, { status: 403 }),
      policy,
      requestId,
    );
  }

  const hasSession = SESSION_COOKIES.some((c) => req.cookies.has(c));
  // /p/<code> is the patient's own visit pass page: public, and it shows only a ticket number and a QR.
  const isPublic = PUBLIC_PAGES.includes(pathname) || pathname.startsWith('/p/');
  if (!isApi && !hasSession && !isPublic && req.method === 'GET') {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return withSecurityHeaders(NextResponse.redirect(url), policy, requestId);
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('x-request-id', requestId);
  requestHeaders.set('Content-Security-Policy', policy);
  return withSecurityHeaders(NextResponse.next({ request: { headers: requestHeaders } }), policy, requestId);
}

export const config = {
  matcher: [{ source: '/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)' }],
};
