"use client";

import { useState } from "react";
import { useAccount, type Profile } from "../../shared/auth/account";
import { explain } from "../../shared/ui/elements";

export default function Editor({ cancel, done }: { cancel?: () => void; done?: () => void }) {
  const { client, me, update } = useAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onboarding = me!.onboarding_required;

  return <form onSubmit={async e => {
    e.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const profile = await client.request<Profile>("/users/me", { method: "PATCH", body: JSON.stringify(data) });
      update(profile);
      done?.();
    } catch (e) {
      setError(explain(e, "Use a visible display name and single-line text without directional controls."));
    } finally { setBusy(false); }
  }}>
    <fieldset disabled={busy}>
      {onboarding && <label>Username<input required name="username" autoCapitalize="none" spellCheck={false}
        autoComplete="username" maxLength={32} pattern="[a-zA-Z0-9_]{5,32}" placeholder="your_username"/>
        <small>5–32 letters (A–Z), numbers or underscores. Stored in lowercase.</small>
      </label>}
      <label>Display name<input required name="display_name" autoComplete="nickname" dir="auto"
        maxLength={64} defaultValue={me!.display_name ?? ""} placeholder="Your name"/></label>
      <label>Bio (optional)<input name="bio" dir="auto" defaultValue={me!.bio ?? ""} maxLength={160} placeholder="A little about you"/></label>
      {onboarding && <p className="warning">Your username is permanent. Check it carefully before continuing.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="primary">{busy ? "Saving…" : onboarding ? "Create profile" : "Save changes"}</button>
        {cancel && <button type="button" className="secondary" onClick={cancel}>Cancel</button>}
      </div>
    </fieldset>
  </form>;
}
