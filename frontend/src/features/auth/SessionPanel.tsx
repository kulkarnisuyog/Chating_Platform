"use client";

import { useEffect, useState } from "react";
import { BrowserSession } from "../../shared/auth/session";
import { ApiError } from "../../shared/api/http";

type Challenge = Awaited<ReturnType<BrowserSession["challenge"]>>;

export default function SessionPanel() {
  const [session, setSession] = useState<BrowserSession>();
  const [signedIn, setSignedIn] = useState(false);
  const [message, setMessage] = useState("Checking browser…");
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const client = new BrowserSession((status, authenticated) => {
      setMessage(status);
      setSignedIn(authenticated);
      if (status === "Signed in" || status.startsWith("Session changed") ||
          status === "Signed out" || status === "Sign in again.") {
        setChallenge(undefined);
        setPhone("");
      }
    });
    void client.start().then(() => setSession(client));
    return () => client.stop();
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); }
    catch (error) {
      const wait = error instanceof ApiError && error.retryAfter ? " Wait " + error.retryAfter + " seconds." : "";
      setMessage((error instanceof Error ? error.message : "Request failed.") + wait);
    } finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-md px-5 py-16">
    <a href="/status" className="text-sm font-semibold">Frap-E / System status</a>
    <h1 className="mt-8 text-3xl font-bold">Browser session</h1>
    <p role="status" className="my-5">{message}</p>
    {session?.supported && <fieldset disabled={busy}
      className="grid gap-3 disabled:opacity-60 [&_button]:rounded-lg [&_button]:border [&_button]:p-3 [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:p-3">
      {signedIn ? <>
        <button onClick={() => run(async () => {
          await session.request("/users/me");
          setMessage("Session verified");
        })}>Check access</button>
        <button onClick={() => run(() => session.logout())}>Log out</button>
        <button onClick={() => {
          if (confirm("Permanently delete the local identity and revoke this device?"))
            void run(() => session.revokeCurrentDevice());
        }}>Forget this device</button>
        <button onClick={() => {
          if (confirm("End every session for this account?")) void run(() => session.logout(true));
        }}>Log out everywhere</button>
      </> : challenge ? <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get("code"));
        void run(() => session.login({ phone, code, challenge_id: challenge.challenge_id }, challenge.generation));
      }}>
        {challenge.development_otp && <p>Development code <output>{challenge.development_otp}</output></p>}
        <label>Verification code<input required name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" /></label>
        <button>Sign in</button>
        <button type="button" onClick={() => setChallenge(undefined)}>Start over</button>
      </form> : <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        void run(async () => setChallenge(await session.challenge(phone)));
      }}>
        <label>International phone number<input required type="tel" autoComplete="tel" value={phone}
          onChange={event => setPhone(event.target.value)} /></label>
        <button>Request code</button>
      </form>}
      <button onClick={() => run(() => session.refresh())}>{signedIn ? "Refresh session" : "Restore session"}</button>
    </fieldset>}
  </main>;
}
