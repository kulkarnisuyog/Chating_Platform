"use client";

import Link from "next/link";
import { useState } from "react";
import { useAccount } from "../../shared/auth/account";
import { Avatar, Icon } from "../../shared/ui/elements";
import Editor from "./Editor";

export default function Profile() {
  const { me } = useAccount();
  const [edit, setEdit] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!me?.display_name) return null;
  return <>
    <p className="eyebrow">Account</p>
    <h1>My profile</h1>
    <section className="card profile">
      <div className="identity">
        <Avatar name={me.display_name}/>
        <div><h2 dir="auto">{me.display_name}</h2><p>@{me.username}</p></div>
        {!edit && <button className="secondary" onClick={() => { setSaved(false); setEdit(true); }}><Icon name="edit"/>Edit profile</button>}
      </div>
      {edit ? <Editor cancel={() => setEdit(false)} done={() => { setEdit(false); setSaved(true); }}/> :
        <><h3>Bio</h3><p dir="auto">{me.bio || "No bio yet"}</p></>}
      <div className="private"><h3>Phone number <span className="pill">Only you</span></h3><p>{me.phone_number}</p></div>
      {saved && <p role="status">Changes saved</p>}
    </section>
    <div className="shortcuts">{(["devices","sessions"] as const).map((name, i) =>
      <Link key={name} href={"/settings/" + name} className="card row">
        <Icon name={name}/>{i ? "Active sessions" : "Your devices"}<Icon name="arrow"/>
      </Link>)}</div>
  </>;
}
