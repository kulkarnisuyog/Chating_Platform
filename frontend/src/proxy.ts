import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  // Next substitutes NODE_ENV at build time. The second gate belongs only to
  // the dev Docker target. APP_ENV=development alone must never loosen CSP.
  const hmr = process.env.NODE_ENV === "development" && process.env.FRAPE_HMR === "1";
  const nonce = randomBytes(24).toString("base64");
  const policy = [
    "default-src 'none'",
    "script-src 'nonce-" + nonce + "' 'strict-dynamic'" + (hmr ? " 'unsafe-eval'" : ""),
    "script-src-attr 'none'",
    "style-src 'self' 'nonce-" + nonce + "'",
    ...(hmr ? ["style-src-elem 'self' 'unsafe-inline'"] : []),
    "style-src-attr 'none'",
    "connect-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "worker-src 'none'",
    "object-src 'none'",
    "trusted-types default",
    // Dev tooling evaluates refresh modules and assigns non-production chunk URLs.
    ...(hmr ? [] : ["require-trusted-types-for 'script'"]),
  ].join("; ");

  // Next reads the request CSP when attaching nonces to the rendered scripts.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.set("x-nonce", nonce);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = { matcher: ["/((?!_next/static/|_next/image/).*)"] };
