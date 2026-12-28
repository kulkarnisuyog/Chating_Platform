import { params } from "./enrollment";
import { pending, readLocal, type Binding } from "./store";
import { hex, utf8 } from "./statement";
import { get } from "idb-keyval";
import type { BrowserSession } from "../auth/session";

export type Head = { generation: string; state: string; revision: number; commitment: string };
export type Kind = "send" | "receive" | "commit-in" | "commit-out";
export type Intent = Head & { kind: Kind; input_hash: string; operation: string };
export type Reservation = Intent & { reservation: string };
export type Final = Reservation & { successor: string };
export type Statement =
  | { action: "initialize" | "retire"; body: Head }
  | { action: "reserve"; body: Intent }
  | { action: "authorize" | "cancel" | "reject"; body: Reservation }
  | { action: "finalize"; body: Final };

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const invalid = () => new Error("Invalid checkpoint statement");

export function checkpointBytes(owner: Binding, statement: Statement) {
  const { action, body } = statement;
  const fields = ["state", "generation", "revision", "commitment"];
  if (![owner.account, owner.device, owner.identity, body.state, body.generation].every(
      v => typeof v === "string" && uuid.test(v)) ||
      !Number.isSafeInteger(body.revision) || body.revision < 0 || body.revision >= Number.MAX_SAFE_INTEGER ||
      typeof body.commitment !== "string" || !digest.test(body.commitment)) throw invalid();
  const p = body as Partial<Final>;
  switch (action) {
    case "initialize":
    case "retire":
      if (action === "initialize" && body.revision !== 0) throw invalid();
      break;
    case "reserve":
    case "authorize":
    case "cancel":
    case "reject":
    case "finalize":
      fields.push("operation", "kind", "input_hash");
      if (typeof p.operation !== "string" || !uuid.test(p.operation) ||
          typeof p.input_hash !== "string" || !digest.test(p.input_hash) ||
          !["send", "receive", "commit-in", "commit-out"].includes(p.kind ?? "")) throw invalid();
      if (action === "reject" && p.kind !== "receive" && p.kind !== "commit-in") throw invalid();
      if (action !== "reserve") {
        fields.push("reservation");
        if (typeof p.reservation !== "string" || !uuid.test(p.reservation)) throw invalid();
      }
      if (action === "finalize") {
        fields.push("successor");
        if (typeof p.successor !== "string" || !digest.test(p.successor) || p.successor === p.commitment)
          throw invalid();
      }
      break;
    default: throw invalid();
  }
  if (Object.getPrototypeOf(body) !== Object.prototype || fields.length !== Object.keys(body).length ||
      !fields.every(k => Object.hasOwn(body, k))) throw invalid();
  return utf8(["Frap-E checkpoint", 1, location.origin, action, owner.account, owner.device,
    owner.identity, body.generation, body.state, body.revision, body.commitment, p.operation ?? null,
    p.reservation ?? null, p.kind ?? null, p.input_hash ?? null,
    p.successor ? body.revision + 1 : null, p.successor ?? null]);
}

// No byte-oriented signing API. Validate a private snapshot before touching key storage.
export async function signCheckpoint(owner: Binding, statement: Statement, session: BrowserSession) {
  const copy = structuredClone(statement);
  checkpointBytes(owner, copy);
  // Resolve access (including any necessary refresh) before taking the auth
  // lock. Inside the lock only read committed state and use Web Crypto.
  const before = await get("relay.auth.state");
  const active = await session.request<Binding & { status: string }>("/devices/current/identity",
    { signal: AbortSignal.timeout(10000) });
  if (active.account !== owner.account || active.device !== owner.device || active.identity !== owner.identity ||
      active.public_key !== owner.public_key || active.status !== "registered") throw invalid();
  return navigator.locks.request("relay-auth", { signal: AbortSignal.timeout(15000) }, async () => {
    const now = await get("relay.auth.state");
    if (!session.supported || !session.signedIn || !before || !now || now.mode !== "active" ||
        now.pending || now.generation !== before.generation) throw invalid();
    return signValidated(owner, copy);
  });
}

async function signValidated(owner: Binding, statement: Statement) {
  const message = checkpointBytes(owner, statement);
  const local = await readLocal(owner);
  if (!local || local.status !== "registered" || local.identity !== owner.identity ||
      local.account !== owner.account || local.device !== owner.device ||
      local.public_key !== owner.public_key || local.version !== 1 || local.key.extractable ||
      (await pending(owner.account)).length) throw invalid();
  const key = await crypto.subtle.unwrapKey("pkcs8", local.sealed, local.key, params(local), "Ed25519", false, ["sign"]);
  return hex(await crypto.subtle.sign("Ed25519", key, message));
}
