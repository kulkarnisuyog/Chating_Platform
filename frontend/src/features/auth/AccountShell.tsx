"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Account, type Profile } from "../../shared/auth/account";
import { BrowserSession } from "../../shared/auth/session";
import { Brand, Icon, explain } from "../../shared/ui/elements";

const links = [
  ["/profile", "profile", "Profile"],
  ["/search", "search", "Search"],
  ["/settings/devices", "devices", "Devices"],
  ["/settings/sessions", "sessions", "Sessions"],
] as const;

export default function AccountShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === "/status" || path === "/session") return children;
  return <div className="frap"><Gate path={path}>{children}</Gate></div>;
}

function Gate({ path, children }: { path: string; children: ReactNode }) {
  const router = useRouter();
  const [client, setClient] = useState<BrowserSession>();
  const [signed, setSigned] = useState(false);
  const [me, setMe] = useState<Profile | null>(null);
  const [notice, setNotice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let live = true;
    const session = new BrowserSession((message, authenticated) => {
      if (!live) return;
      setSigned(authenticated);
      if (!authenticated) {
        setMe(null);
        setLoadError("");
      }
      setNotice(["Signed in", "Signed out"].includes(message) ? "" : message);
    });
    void session.start().then(async () => {
      await session.ready;
      if (live) setClient(session);
    });
    return () => { live = false; session.stop(); };
  }, []);

  useEffect(() => {
    if (!client || !signed) return;
    const controller = new AbortController();
    setLoadError("");
    client.request<Profile>("/users/me", { signal: controller.signal })
      .then(profile => { if (!controller.signal.aborted && client.signedIn) setMe(profile); })
      .catch(error => { if (!controller.signal.aborted && client.signedIn) setLoadError(explain(error)); });
    return () => controller.abort();
  }, [client, signed, retry]);

  const destination = !client || !client.supported ? null :
    !signed ? "/login" : !me ? null : me.onboarding_required ? "/onboarding" :
    ["/", "/onboarding", "/login"].includes(path) ? "/profile" : path;
  useEffect(() => {
    if (destination && path !== destination) router.replace(destination);
  }, [destination, path, router]);

  async function leave(forget = false) {
    if (forget && !confirm("Forget this device? This permanently removes its local identity and revokes the device. Signing in again creates a new device without previous message history.")) return;
    setLeaving(true);
    try { await (forget ? client!.revokeCurrentDevice() : client!.logout()); }
    catch (error) { setNotice(explain(error)); }
    finally { setLeaving(false); }
  }

  if (!destination || destination !== path) {
    return <main className="centered"><Brand />
      <p role="status">{loadError || (client && !client.supported ? notice : "Opening your account…")}</p>
      {loadError && <button className="primary" onClick={() => setRetry(retry + 1)}>Try again</button>}
      <Link href="/status">System status</Link>
    </main>;
  }

  const setup = path === "/onboarding" || path === "/login";
  return <Account.Provider value={{ client: client!, me, update: setMe }}>
    <header className="bar"><div className="barInner">
      <Link href="/"><Brand /></Link>
      {!setup && <nav aria-label="Account">
        {links.map(([href, icon, label]) => <Link key={href} href={href}
          aria-current={path === href || (icon === "search" && path.startsWith("/users/")) ? "page" : undefined}>
          <Icon name={icon}/>{label}
        </Link>)}
      </nav>}
      {signed ? <div className="actions">
        <button className="textBtn" disabled={leaving} onClick={() => leave()} title="Keep this device's encrypted identity"><Icon name="exit"/>Log out</button>
        <button className="textBtn" disabled={leaving} onClick={() => leave(true)}>Forget this device</button>
      </div> :
        <Link className="textBtn" href="/status"><Icon name="pulse"/>System status</Link>}
    </div></header>
    {notice && <div className="notice" role="status">{notice}
      {!signed && <button className="textBtn" onClick={() => client!.refresh().catch(e => setNotice(explain(e)))}>Restore session</button>}
    </div>}
    <main className={setup ? "setup" : "workspace"} key={me?.id ?? "guest"}>{children}</main>
  </Account.Provider>;
}
