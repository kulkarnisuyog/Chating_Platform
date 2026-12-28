import { useCallback, useEffect, useState } from "react";
import { useAccount } from "../../shared/auth/account";
import type { State } from "../../shared/identity/enrollment";

const labels = {
  checking: "Checking device identity…",
  new: "No identity registered. Set one up to bind a signing key to this device.",
  pending: "Registration incomplete. Retry with the existing key.",
  registered: "Identity registered on this device.",
  blocked: "Identity unavailable or changed. Use Forget this device and sign in again to replace it. Previous history cannot be restored.",
  failed: "Could not finish checking this identity. Check your connection and browser storage.",
};

export default function DeviceIdentity() {
  const { client } = useAccount();
  const [status, setStatus] = useState<keyof typeof labels>("checking");
  const check = useCallback(async (enroll: boolean) => {
    setStatus("checking");
    try {
      const state: State = await client.deviceIdentity(enroll);
      setStatus(state);
    } catch { setStatus("failed"); }
  }, [client]);
  useEffect(() => { void check(false); }, [check]);
  return <section className="card">
    <h2>Device identity</h2>
    <p aria-live="polite">{labels[status]}</p>
    <p>Logging out keeps your encrypted key here. Choose “Forget this device” to remove it permanently.</p>
    {status === "failed" && <button className="secondary" onClick={() => check(false)}>Check identity</button>}
    {(status === "new" || status === "pending") &&
      <button className="primary" onClick={() => check(true)}>
        {status === "new" ? "Set up identity" : "Retry registration"}
      </button>}
  </section>;
}
