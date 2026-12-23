"use client";

import { useEffect, useState } from "react";
import { useAccount } from "../../shared/auth/account";
import { ApiError } from "../../shared/api/http";
import { explain, Icon } from "../../shared/ui/elements";
import type { BrowserSession } from "../../shared/auth/session";

type Challenge = Awaited<ReturnType<BrowserSession["challenge"]>>;

function Delivery() {
  return <svg className="delivery" viewBox="0 0 420 360" aria-hidden="true">
    <defs>
      <linearGradient id="fold" x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#fcfdff"/><stop offset="1" stopColor="#bcc9ff"/>
      </linearGradient>
    </defs>
    <g fill="none" stroke="#dddfff" opacity=".25">
      <circle cx="212" cy="165" r="147"/><circle cx="212" cy="165" r="109"/>
    </g>
    <circle cx="327" cy="74" r="10" fill="#c4f79a"/>
    <circle cx="108" cy="134" r="5" fill="#efdfae"/>
    <path d="M-10 317Q54 345 115 296C191 228 55 210 75 266Q98 318 209 213"
      fill="none" stroke="#d8dbff" strokeWidth="2.4" strokeDasharray="6 7" strokeLinecap="round"/>
    <g transform="rotate(-11 215 170)">
      <path d="M99 100h229a20 20 0 0 1 20 20v119a20 20 0 0 1-20 20H99a20 20 0 0 1-20-20V120a20 20 0 0 1 20-20" fill="#afaefa" opacity=".35" transform="translate(1 13)"/>
      <rect x="79" y="100" width="269" height="159" rx="20" fill="#aaaefc"/>
      <path d="M84 252l112-90q17-14 35 0l112 90q-5 7-15 7H99q-10 0-15-7" fill="url(#fold)"/>
      <path d="M80 114q4-14 19-14h229q15 0 19 14l-116 81q-18 13-36 0z" fill="white"/>
      <circle cx="214" cy="184" r="24" fill="#c4f79a"/>
      <path d="M203 184l8 8 14-16" stroke="#1b3564" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round"/>
    </g>
    <path fill="#fff" d="M85 51q3 18 20 20-17 2-20 20-2-18-20-20 18-2 20-20m253 198q3 16 16 18-14 2-16 18-2-16-16-18 14-2 16-18"/>
  </svg>;
}

export default function Login() {
  const { client } = useAccount();
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [resendAt, setResendAt] = useState(0);
  const [expires, setExpires] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const expired = !!challenge && now >= expires;

  useEffect(() => {
    if (!challenge && !resendAt) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [challenge, resendAt]);

  async function submit(code?: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      if (code && challenge) {
        await client.login({ phone, code, challenge_id: challenge.challenge_id }, challenge.generation);
      } else {
        const next = await client.challenge(phone);
        setNow(Date.now());
        setResendAt(Date.now() + next.resend_after * 1000);
        setExpires(Date.now() + next.expires_in * 1000);
        setChallenge(next);
      }
    } catch (e) {
      if (e instanceof ApiError && e.retryAfter) setResendAt(Date.now() + Number(e.retryAfter) * 1000);
      setError(e instanceof ApiError && e.status === 401 ? "Incorrect or expired code. Try again." :
        explain(e, "Enter a valid phone number with its country code."));
    } finally { setBusy(false); }
  }

  return <section className="loginCard">
    <aside className="art"><Delivery/><div><h2>One number.<br/>All your devices.</h2>
      <p>Find people by username and manage where you’re signed in.</p></div></aside>
    <div className="loginBody">
      <p className="eyebrow">{challenge ? "Step 2 of 2" : "Welcome to Frap-E"}</p>
      <h1>{challenge ? "Enter your code" : "Sign in"}</h1>
      <p className="intro">{challenge ? <>Enter the six-digit code for <bdi>{phone}</bdi>.</> :
        "Use your phone number to sign in or create an account."}</p>
      <form key={challenge?.challenge_id ?? "phone"} onSubmit={e => {
        e.preventDefault();
        void submit(challenge ? String(new FormData(e.currentTarget).get("code")) : undefined);
      }}>
        <fieldset disabled={busy}>
          {challenge ? <>
            <label>Verification code<input className="otp" required name="code" inputMode="numeric"
              autoFocus autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" placeholder="000000"/></label>
            {expired ? <p role="alert">Code expired. Request a new code.</p> :
              challenge.development_otp && <p className="mock">Development code <output>{challenge.development_otp}</output></p>}
          </> : <label>Phone number<span className="inputIcon"><Icon name="phone"/>
            <input type="tel" required autoComplete="tel" value={phone} placeholder="+1 202 555 0123"
              maxLength={40} onChange={e => { setPhone(e.target.value); setError(""); }}/></span>
            <small>Include the + and country code.</small></label>}
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={expired || (!challenge && wait > 0)}>
            {busy ? "Please wait…" : challenge ? "Sign in" : wait ? "Try again in " + wait + "s" : "Send code"}<Icon name="arrow"/>
          </button>
          {challenge && <div className="row">
            <button type="button" className="textBtn" onClick={() => { setChallenge(undefined); setResendAt(0); setError(""); }}>Change number</button>
            <button type="button" className="textBtn" disabled={wait > 0} onClick={() => submit()}>
              {wait ? "Resend in " + wait + "s" : "Resend code"}
            </button>
          </div>}
        </fieldset>
      </form>
    </div>
  </section>;
}
