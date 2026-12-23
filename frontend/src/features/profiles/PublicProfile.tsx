"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useResource } from "../../shared/api/useResource";
import type { PublicProfile as Profile } from "../../shared/auth/account";
import { Avatar } from "../../shared/ui/elements";

export default function PublicProfile() {
  const { id } = useParams<{id: string}>();
  return <>
    <Link href="/search">← Back to search</Link>
    <h1>Public profile</h1>
    {/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ?
      <Details id={id.toLowerCase()}/> : <p role="alert">Profile unavailable.</p>}
  </>;
}

function Details({ id }: { id: string }) {
  const { data, error } = useResource<Profile>("/users/" + id, "Profile unavailable.");
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading profile…</p>;
  return <section className="card profile">
    <div className="identity"><Avatar name={data.display_name}/>
      <div><h2 dir="auto">{data.display_name}</h2><p>@{data.username}</p></div>
    </div>
    <h3>Bio</h3><p dir="auto">{data.bio || "No bio yet"}</p>
  </section>;
}
