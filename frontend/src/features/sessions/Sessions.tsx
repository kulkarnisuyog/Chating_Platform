"use client";

import { useResource } from "../../shared/api/useResource";
import { useAccount } from "../../shared/auth/account";
import { type Access, AccessHeader, date, useAction } from "../../shared/ui/access";

type Session = Access & { last_used_at: string; expires_at: string };

export default function Sessions() {
  const { client } = useAccount();
  const { data, error, reload } = useResource<Session[]>("/sessions");
  const { run, busy, failure } = useAction(reload);
  return <>
    <p className="eyebrow">Account security</p><h1>Sessions</h1>
    <p className="intro">Review active sign-ins. Ending a session keeps the device registered.</p>
    {error && <p role="alert">{error} <button className="textBtn" onClick={reload}>Retry</button></p>}
    {failure && <p role="alert">{failure}</p>}
    {!data && !error && <p role="status">Loading sessions…</p>}
    <fieldset disabled={busy}>
      {data?.map(s => <section className="card access" key={s.id}>
        <AccessHeader item={s}/>
        <p>{s.platform} · Last used {date(s.last_used_at)}</p>
        <p>Started {date(s.created_at)} · Expires {date(s.expires_at)}</p>
        <button className="danger" onClick={() => {
          if (confirm(s.current ? "End this session and log out?" : "End this session?")) {
            void run(() => s.current ? client.logout() : client.request<void>("/sessions/" + s.id, { method: "DELETE" }));
          }
        }}>{s.current ? "End current session" : "End session"}</button>
      </section>)}
      <div className="actions">
        {data && data.length > 1 && <button className="secondary" onClick={() => {
          if (confirm("End every session except this one?")) void run(() => client.request<void>("/sessions/revoke-others", { method: "POST" }));
        }}>End other sessions</button>}
        <button className="danger" onClick={() => {
          if (confirm("Log out on every device, including this browser?")) void run(() => client.logout(true));
        }}>Log out everywhere</button>
      </div>
    </fieldset>
  </>;
}
