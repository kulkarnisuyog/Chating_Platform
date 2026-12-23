"use client";

import { useEffect, useState } from "react";
import { useAccount } from "../auth/account";
import { explain } from "../ui/elements";

export function useResource<T>(path: string, missing?: string) {
  const { client } = useAccount();
  const [result, setResult] = useState<{ path: string; data?: T; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    client.request<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ path, data });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ path, error: error.status === 404 && missing ? missing : explain(error) });
    });
    return () => controller.abort();
  }, [path, client, attempt, missing]);
  return {
    ...(result?.path === path ? result : {}),
    reload: () => { setResult(undefined); setAttempt(n => n + 1); },
  };
}
