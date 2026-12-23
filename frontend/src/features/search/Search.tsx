"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { type Person, useAccount } from "../../shared/auth/account";
import { Avatar, Icon, explain } from "../../shared/ui/elements";

type Results = { items: Person[]; next_cursor: string | null };

export default function Search() {
  const { client } = useAccount();
  const [input, setInput] = useState("");
  const [cursor, setCursor] = useState("");
  const [items, setItems] = useState<Person[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const prefix = input.trim().replace(/^@/, "").toLowerCase();
  const valid = /^[a-z0-9_]{3,32}$/.test(prefix);

  useEffect(() => {
    if (!valid) return;
    const ac = new AbortController();
    setBusy(true);
    setMessage("");
    const timer = setTimeout(async () => {
      try {
        const query = { q: prefix, limit: "10", ...(cursor ? { cursor } : {}) };
        const page = await client.request<Results>("/users/search", { query, signal: ac.signal });
        if (ac.signal.aborted) return;
        setItems(previous => cursor ? [...previous, ...page.items] : page.items);
        setNext(page.next_cursor);
        if (!cursor && !page.items.length) setMessage("No matching profiles.");
      } catch (error) {
        if (!ac.signal.aborted) setMessage(explain(error));
      } finally {
        if (!ac.signal.aborted) setBusy(false);
      }
    }, cursor ? 0 : 350);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [client, prefix, valid, cursor, attempt]);

  return <>
    <p className="eyebrow">Directory</p><h1>Find people</h1>
    <div className="card">
      <label>Search by username<span className="inputIcon"><Icon name="search"/>
        <input type="search" autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="@username"
          value={input} onChange={e => {
            const value = e.target.value;
            setInput(value);
            if (value.trim().replace(/^@/, "").toLowerCase() !== prefix) {
              setItems([]); setCursor(""); setNext(null); setMessage(""); setBusy(false);
            }
          }}/></span></label>
      <p role="status">{busy ? "Searching…" : !valid ? "Enter 3–32 letters, numbers or underscores." : message}</p>
      <ul>{items.map(person => <li key={person.id}>
        <Link href={"/users/" + person.id} className="person">
          <Avatar name={person.display_name}/>
          <div><strong dir="auto">{person.display_name}</strong><p>@{person.username}</p></div>
          <Icon name="arrow"/>
        </Link>
      </li>)}</ul>
      {message && message !== "No matching profiles." && <button className="textBtn" onClick={() => setAttempt(n => n + 1)}>Try again</button>}
      {next && !message && <button disabled={busy} className="secondary" onClick={() => setCursor(next)}>Load more</button>}
    </div>
  </>;
}
