"use client";

import { useState } from "react";
import { explain } from "./elements";

export type Access = { id: string; current: boolean; device_name: string; platform: string; created_at: string };

export function date(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function useAction(reload: () => void) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await action();
      reload();
    } catch (error) { setFailure(explain(error, "Enter a visible name of up to 100 characters.")); }
    finally { setBusy(false); }
  }
  return { busy, failure, run };
}

export function AccessHeader({ item }: { item: Access }) {
  return <div className="row">
    <h2 dir="auto">{item.device_name}</h2>
    {item.current && <span className="pill">This browser</span>}
  </div>;
}
