"use client";

import { useState } from "react";
import { useResource } from "../../shared/api/useResource";
import { useAccount } from "../../shared/auth/account";
import { type Access, AccessHeader, date, useAction } from "../../shared/ui/access";
import DeviceIdentity from "./DeviceIdentity";

type Device = Access & { last_seen_at: string; has_active_session: boolean };

export default function Devices() {
  const { client } = useAccount();
  const { data, error, reload } = useResource<Device[]>("/devices");
  const [edit, setEdit] = useState("");
  const { run, busy, failure } = useAction(reload);
  return <>
    <p className="eyebrow">Account security</p><h1>Devices</h1>
    <p className="intro">Registered devices stay here after logout. Last activity reflects sign-in and session refresh.</p>
    <DeviceIdentity />
    {error && <p role="alert">{error} <button className="textBtn" onClick={reload}>Retry</button></p>}
    {failure && <p role="alert">{failure}</p>}
    {!data && !error && <p role="status">Loading devices…</p>}
    <fieldset disabled={busy}>
      {data?.map(device => <section key={device.id} className="card access">
        <AccessHeader item={device}/>
        <p>{device.platform} · {device.has_active_session ? "Signed in" : "Signed out"}</p>
        <p>Last activity {date(device.last_seen_at)}</p>
        {edit === device.id ? <form onSubmit={event => {
          event.preventDefault();
          const device_name = new FormData(event.currentTarget).get("name");
          void run(async () => {
            await client.request("/devices/" + device.id, { method: "PATCH", body: JSON.stringify({ device_name }) });
            setEdit("");
          });
        }}>
          <label>Device name<input name="name" required autoFocus maxLength={100} defaultValue={device.device_name}/></label>
          <div className="actions"><button className="primary">Save name</button>
            <button className="secondary" type="button" onClick={() => setEdit("")}>Cancel</button></div>
        </form> : <div className="actions">
          <button className="secondary" onClick={() => setEdit(device.id)}>Rename</button>
          <button className="danger" onClick={() => {
            if (confirm(device.current ? "Permanently revoke this device and sign out of this browser?" :
              "Permanently revoke this device and end its sessions?")) {
              void run(() => device.current ? client.revokeCurrentDevice(device.id) :
                client.request<void>("/devices/" + device.id, { method: "DELETE" }));
            }
          }}>Revoke device</button>
        </div>}
      </section>)}
    </fieldset>
  </>;
}
