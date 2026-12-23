export class ApiError extends Error {
  constructor(readonly status: number, readonly retryAfter: string | null) {
    super(status === 429 ? "Too many requests. Try again later." :
      status === 503 ? "Service unavailable. Try again later." :
      status === 403 ? "Check the configured site address." :
      status === 401 ? "Invalid or expired credentials." : "Request failed.");
  }
}

export function online() {
  if (!navigator.onLine) throw new Error("Offline. Reconnect to continue.");
}

// Fixed same-origin paths only. Never follow redirects with credentials.
export type ApiRequest = RequestInit & { query?: Record<string, string> };

export function send(path: string, { query, ...init }: ApiRequest, token?: string) {
  online();
  if (!/^\/[a-z0-9_/-]+$/.test(path)) throw new Error("Invalid API path.");
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", "Bearer " + token);
  if (init.body) headers.set("Content-Type", "application/json");
  const suffix = query ? "?" + new URLSearchParams(query) : "";
  return fetch("/api/v1" + path + suffix, {
    ...init, headers, cache: "no-store", redirect: "error",
    credentials: path.startsWith("/auth/") ? "same-origin" : "omit",
  });
}

export async function result<T>(response: Response): Promise<T> {
  if (!response.ok) throw new ApiError(response.status, response.headers.get("Retry-After"));
  return response.status === 204 ? undefined as T : await response.json();
}
