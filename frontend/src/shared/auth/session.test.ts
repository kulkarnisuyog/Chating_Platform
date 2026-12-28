// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { clear, get, set } from "idb-keyval";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserSession } from "./session";

const key = "relay.auth.state";
const active = { mode: "active", generation: "first" };
let session: BrowserSession;

async function start(fetch: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", { onLine: true, locks: {
    request: (_: string, options: unknown, run: () => Promise<void>) => run(),
  } });
  localStorage.setItem(key, JSON.stringify(active));
  session = new BrowserSession(() => {});
  await session.start();
}

afterEach(async () => {
  await clear();
  session.stop();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function grant() {
  return Response.json({ account_id: "account", device_id: "device", access_token: "memory-only", installation_id: "test-install",
    session_id: "session", expires_in: 600 });
}

it("coalesces simultaneous restoration and reads in the same tab", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(grant())
    .mockImplementation(() => Promise.resolve(Response.json({})));
  await start(fetch);
  await Promise.all([session.refresh(), session.refresh(), session.request("/users/me"),
    session.request("/sessions")]);
  expect(fetch.mock.calls.filter(([path]) => path.endsWith("/refresh"))).toHaveLength(1);
  expect(JSON.stringify(await get(key))).not.toContain("memory-only");
  expect(JSON.stringify(localStorage)).not.toContain("memory-only");
  expect(fetch.mock.calls[1][1].headers.get("Authorization")).toBe("Bearer memory-only");
});

it("discards a delayed response after a different login", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(grant()).mockImplementationOnce(async () => {
    await set(key, { ...active, generation: "another" });
    return Response.json({ private: true });
  });
  await start(fetch);
  await session.refresh();
  await expect(session.request("/users/me")).rejects.toThrow("Session changed");
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("does not retry a mutation on a 401", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(grant())
    .mockResolvedValueOnce(new Response(null, { status: 401 }));
  await start(fetch);
  await session.refresh();
  await expect(session.request("/users/me", { method: "PATCH" })).rejects.toMatchObject({ status: 401 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("ignores a stale localStorage pending marker after the owner committed", async () => {
  const fetch = vi.fn().mockImplementation(() => Promise.resolve(grant()));
  await start(fetch);
  await session.refresh();
  localStorage.setItem(key, JSON.stringify({ ...active, pending: "refresh" }));
  await session.refresh();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await get(key)).toEqual(active);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(active);
});
