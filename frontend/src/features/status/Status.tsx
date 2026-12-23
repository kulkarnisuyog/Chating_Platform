"use client";

import { useEffect, useState } from "react";

type Checks = { postgres: boolean; redis: boolean };
type Result = Checks | "loading" | "offline";

export default function Status() {
  const [result, setResult] = useState<Result>("loading");
  const [attempt, retry] = useState(0);
  const [checked, setChecked] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let active = true;
    async function check() {
      let next: Result = "offline";
      try {
        const response = await fetch("/health/ready", {
          cache: "no-store", signal: controller.signal,
        });
        const data = await response.json();
        if (typeof data.postgres === "boolean" && typeof data.redis === "boolean" &&
            (data.postgres && data.redis
              ? response.status === 200 && data.status === "ready"
              : response.status === 503 && data.status === "unavailable")) {
          next = data;
        }
      } catch {
        // A failed proxy or timeout leaves both dependency states unknown.
      } finally {
        clearTimeout(timer);
        if (active) {
          setResult(next);
          setChecked(new Date().toLocaleTimeString());
        }
      }
    }
    void check();
    return () => { active = false; clearTimeout(timer); controller.abort(); };
  }, [attempt]);

  const loading = result === "loading";
  const checks = typeof result === "object" ? result : null;
  const healthy = checks?.postgres && checks.redis;
  const color = loading ? "text-sky-400" : healthy ? "text-emerald-400" : "text-amber-400";

  return (
    <main className="mx-auto max-w-2xl px-5 py-12 sm:py-24">
      <header className="mb-10 flex items-center gap-3">
        <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
          <rect width="36" height="36" rx="11" fill="#4f46e5"/>
          <path d="M8 19h6l4-9 3 16 3-9h5" fill="none" stroke="white" strokeWidth="2.5" strokeLinejoin="round"/>
        </svg>
        <a href="/" className="text-2xl font-bold tracking-tight">Frap-E</a>
        <h1 className="ml-auto text-sm font-medium">System status</h1>
      </header>
      <section role="status" className="overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
        <div className="relative overflow-hidden bg-slate-900 px-7 py-10 text-white sm:px-10 dark:bg-slate-800">
          <svg aria-hidden="true" viewBox="0 0 180 180" className={`absolute -right-5 top-0 h-full opacity-30 ${color}`}>
            {[30, 55, 80, 105].map(r => <circle key={r} cx="100" cy="90" r={r} stroke="currentColor" fill="none"/>)}
            <circle cx="100" cy="90" r="10" fill="currentColor"/>
          </svg>
          <div className={`relative mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-widest ${color}`}>
            <span className="size-2 rounded-full bg-current"/>Service health
          </div>
          <h2 className="relative text-3xl font-semibold tracking-tight">
            {loading ? "Checking services…" : healthy ? "All systems healthy" : "Service unavailable"}
          </h2>
        </div>
        {(["postgres", "redis"] as const).map(key => (
          <div key={key} className="mx-7 flex items-center justify-between border-b border-slate-200 py-6 last:border-0 sm:mx-10 dark:border-slate-700">
            <span className="font-semibold">{key === "postgres" ? "PostgreSQL" : "Redis"}</span>
            <span className={`text-sm font-medium ${!checks ? "" : checks[key] ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
              {loading ? "Checking…" : !checks ? "Unknown" : checks[key] ? "Healthy" : "Unavailable"}
            </span>
          </div>
        ))}
      </section>
      <footer className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm">
        <span>{loading ? "Waiting for the API…" : "Last checked " + checked}</span>
        <button disabled={loading} onClick={() => { setResult("loading"); retry(n => n + 1); }}
          className="cursor-pointer rounded-xl bg-indigo-600 px-5 py-3 font-semibold text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-60">
          Check again
        </button>
      </footer>
    </main>
  );
}
