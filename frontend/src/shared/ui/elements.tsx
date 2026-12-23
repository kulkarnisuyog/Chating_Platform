import { ApiError } from "../api/http";

const paths = {
  profile: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
  devices: "M11 18H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1M7 21h4M2 14h9m3-3q0-1 1-1h6q1 0 1 1v9q0 1-1 1h-6q-1 0-1-1zm4 7h.1",
  sessions: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l4 2",
  exit: "M10 4H5q-2 0-2 2v12q0 2 2 2h5M9 12h12m-5-5 5 5-5 5",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  edit: "m4 15-1 6 6-1L21 8l-5-5zM13 6l5 5",
  phone: "M6 5q0-3 3-3h6q3 0 3 3v14q0 3-3 3H9q-3 0-3-3zM11 18h2",
  pulse: "M2 12h5l3-8 4 16 3-8h5",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function Brand() {
  return <span className="brand"><svg aria-hidden="true" width="38" height="38" viewBox="0 0 40 40">
    <rect width="40" height="40" rx="13" fill="#5545d9"/>
    <path fill="white" d="M9 10h23l-5 6H15v4h10l-5 6h-5v4l-6 3z"/>
  </svg>Frap-E</span>;
}

export function Avatar({ name }: { name: string }) {
  return <span className="avatar" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>;
}

export function explain(error: unknown, invalid = "Check your input and try again.") {
  if (error instanceof ApiError) {
    if (error.status === 422) return invalid;
    if (error.status === 409) return "That username is taken or reserved. Choose another.";
    if (error.status === 404) return "This item is no longer available.";
    if (error.retryAfter) return error.message + " Wait " + error.retryAfter + " seconds.";
  }
  if (error instanceof TypeError) return "Could not reach Frap-E. Check your connection.";
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}
