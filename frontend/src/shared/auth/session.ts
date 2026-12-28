import { get, set } from "idb-keyval";
import { ApiError, type ApiRequest, online, result, send } from "../api/http";
import { enrollment } from "../identity/enrollment";
import { erase, forget, forgotten, pending, storedDevices, type Owner } from "../identity/store";

const KEY = "relay.auth.state";
const INSTALLATION = "relay.installation";
type Operation = "refresh" | "otp/verify" | "logout" | "logout-all";
type State = {
  generation: string;
  mode: "active" | "out" | "required" | "unknown";
  pending?: Operation;
};
type Grant = {
  account_id: string;
  device_id: string;
  access_token: string;
  installation_id: string;
  expires_in: number;
  session_id: string;
};
type Challenge = { challenge_id: string; development_otp?: string; expires_in: number; resend_after: number };
type Proof = { phone: string; challenge_id: string; code: string };
const changed = () => new Error("Session changed. Start again.");
const unsupported = "Use HTTPS or configured loopback with Web Locks and site storage enabled.";

// WebKit can grant the next Web Lock before another process sees a
// localStorage update. Always consult the committed record, even on handoff.
async function read(): Promise<State> {
  const state = await get<State>(KEY) ?? JSON.parse(localStorage.getItem(KEY) ?? "null");
  if (!state) return { generation: "initial", mode: "unknown" };
  if (typeof state.generation !== "string" || !["unknown", "active", "out", "required"].includes(state.mode))
    throw new Error(unsupported);
  return state;
}

async function write(state: State) {
  // Await transaction completion before dispatch and before releasing the lock.
  await set(KEY, state);
  // Notify other tabs and preserve compatibility with pre-IndexedDB sessions.
  localStorage.setItem(KEY, JSON.stringify(state));
}

function reset(mode: State["mode"]): State {
  return { generation: crypto.randomUUID(), mode };
}

async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const waiting = new AbortController();
  const timeout = setTimeout(() => waiting.abort(), 15_000);
  try {
    return await navigator.locks.request("relay-auth", { signal: waiting.signal }, async () => {
      clearTimeout(timeout);
      return await work();
    });
  } catch (error) {
    if (waiting.signal.aborted) throw new Error("Another tab is busy. Retry when ready.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export class BrowserSession {
  private token?: Owner & { value: string; until: number; session: string };
  private generation = "";
  private flight?: Promise<void>;
  private enabled = false;
  private stopped = false;

  constructor(private notify: (status: string, signedIn: boolean) => void) {}

  private show(status: string) {
    if (!this.stopped) this.notify(status, !!this.token);
  }

  private async reconcile() {
    const state = await read();
    if (this.generation !== state.generation) {
      this.generation = state.generation;
      this.token = undefined;
      this.show(state.mode === "required" ? "Sign in again." :
        state.mode === "active" ? "Session changed. Restore to continue." : "Signed out");
    }
    return state;
  }

  async start() {
    try {
      if (!window.isSecureContext || !navigator.locks?.request) throw new Error();
      const probe = crypto.randomUUID();
      localStorage.setItem(probe, "1");
      localStorage.removeItem(probe);
      await this.reconcile();
      if (this.stopped) return;
      this.enabled = true;
    } catch {
      this.enabled = false;
      this.show(unsupported);
      return;
    }
    window.addEventListener("storage", this.onStorage);
    window.addEventListener("pageshow", this.resume);
    window.addEventListener("online", this.resume);
    document.addEventListener("visibilitychange", this.resume);
    this.ready = this.restore().catch(this.disable);
  }

  stop() {
    this.stopped = true;
    this.token = undefined;
    window.removeEventListener("storage", this.onStorage);
    window.removeEventListener("pageshow", this.resume);
    window.removeEventListener("online", this.resume);
    document.removeEventListener("visibilitychange", this.resume);
  }

  get supported() { return this.enabled && !this.stopped; }
  ready: Promise<void> = Promise.resolve();
  get signedIn() { return !!this.token; }

  private onStorage = (event: StorageEvent) => {
    if (event.key === KEY || event.key === null) void this.reconcile().catch(this.disable);
  };

  private disable = () => {
    this.enabled = false;
    this.token = undefined;
    this.show(unsupported);
  };

  private resume = () => {
    if (!document.hidden && this.supported) void this.restore().catch(this.disable);
  };

  private async restore() {
    const state = await this.reconcile();
    if (!navigator.onLine) return this.show("Offline. Reconnect to continue.");
    if (state.pending || ((state.mode === "active" || state.mode === "unknown") &&
        (!this.token || this.token.until <= Date.now()))) {
      await this.refresh().catch(error => this.show(error.message));
    } else if (this.token) this.show("Signed in");
  };

  async challenge(phone: string) {
    if (!this.supported) throw new Error(unsupported);
    const { generation } = await this.reconcile();
    const data = await result<Challenge>(await send("/auth/otp/request", {
      method: "POST", body: JSON.stringify({ phone }), signal: AbortSignal.timeout(10_000),
    }));
    if (generation !== (await this.reconcile()).generation) throw changed();
    return { ...data, generation };
  }

  login(proof: Proof, generation: string) {
    return this.change("otp/verify", generation, proof);
  }

  async logout(all = false) {
    const generation = this.generation;
    if (all) await this.access();
    return this.change(all ? "logout-all" : "logout", generation);
  }

  async deviceIdentity(enroll = false) {
    const generation = this.generation;
    await this.access();
    return exclusive(async () => {
      const state = await this.reconcile();
      const auth = this.token;
      if (!auth || generation !== state.generation || state.pending || state.mode !== "active") throw changed();
      const check = () => {
        if (!this.supported || this.token !== auth || Date.now() >= auth.until) throw changed();
      };
      try {
        return await enrollment({ account: auth.account, device: auth.device, session: auth.session,
          token: auth.value, check }, enroll);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          this.token = undefined;
          this.show("Session expired. Restore to continue.");
        }
        throw error;
      }
    });
  }

  // A single durable transaction destroys the local key and records the outstanding
  // server revocation. Never save a bearer or replay an interrupted refresh.
  async revokeCurrentDevice(id?: string) {
    const generation = this.generation;
    return exclusive(async () => {
      const state = await this.reconcile();
      const auth = this.token;
      if (!this.supported || !auth || generation !== state.generation || (id && auth.device !== id))
        throw changed();
      await forget(auth);
      this.token = undefined;
      this.show("Finishing device removal…");
      try {
        await this.finishForgetting(auth, auth.value);
      } catch {
        this.show("Device removal pending. Reconnect or sign in again to finish.");
        throw new Error("Device removal pending. Reconnect or sign in again to finish.");
      }
    });
  }

  private async finishForgetting(owner: Owner, token: string) {
    for (const device of await pending(owner.account)) {
      const response = await send("/devices/" + device, {
        method: "DELETE", signal: AbortSignal.timeout(10_000),
      }, token);
      if (response.status !== 204 && (response.status !== 404 || owner.device === device)) throw changed();
      await forgotten({ account: owner.account, device });
      if (owner.device === device) {
        await write(reset("out"));
        await this.reconcile();
        return true;
      }
    }
    return false;
  }

  // An expired session alone never proves a device was revoked. Reconcile only
  // after the same account signs back in with a different server device ID.
  private async removeRevoked(owner: Owner, token: string) {
    const previous = (await storedDevices(owner.account)).filter(id => id !== owner.device);
    if (!previous.length) return;
    const devices = await result<{ id: string; current: boolean }[]>(await send("/devices",
      { signal: AbortSignal.timeout(10_000) }, token));
    if (!devices.some(d => d.current && d.id === owner.device)) throw changed();
    for (const device of previous)
      if (!devices.some(d => d.id === device)) await erase({ account: owner.account, device });
  }

  refresh() {
    if (!this.flight) {
      this.flight = this.change("refresh", this.generation).finally(() => { this.flight = undefined; });
    }
    return this.flight;
  }

  private async change(op: Operation, generation: string, proof?: Proof) {
    if (!this.supported) throw new Error(unsupported);
    online();
    await exclusive(async () => {
      if (this.stopped) throw changed();
      let state = await this.reconcile();
      if (generation !== state.generation) throw changed();
      // Acquiring the lock proves a prior pending operation lost its owner.
      if (state.pending) {
        await write(reset("required"));
        state = await this.reconcile();
        if (!proof) throw new Error("Previous request interrupted. Sign in again.");
      }
      if (!proof && (state.mode === "out" || state.mode === "required")) throw changed();
      if (op === "logout-all" && !this.token) throw changed();
      const body = proof ? JSON.stringify({
        ...proof, installation_id: localStorage.getItem(INSTALLATION) ?? undefined,
      }) : undefined;
      online();
      await write({ ...state, pending: op });
      // The commit is asynchronous. An offline transition here is still pre-dispatch.
      if (!navigator.onLine || this.stopped) {
        await write(state);
        online();
        throw changed();
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      let settled = false;
      try {
        const response = await send("/auth/" + op, {
          method: "POST", headers: { "X-Relay-CSRF": "1" }, body, signal: controller.signal,
        }, op === "logout-all" ? this.token?.value : undefined);
        const status = response.status;
        if (!response.ok) {
          await response.arrayBuffer();
          const refused = ([429, 503].includes(status) &&
            response.headers.get("X-Auth-Outcome") === "unchanged") ||
            status === 403 || status === 422 || (status === 401 && !!proof);
          if (refused || status === 401) {
            await write(refused ? state : reset("out"));
            settled = true;
            await this.reconcile();
            if (status === 401 && op === "refresh" && state.mode === "unknown") return;
            throw new ApiError(status, response.headers.get("Retry-After"));
          }
          throw new Error();
        }
        if (op === "logout" || op === "logout-all") {
          if (status !== 204) throw new Error();
          await write(reset("out"));
          await this.reconcile();
        } else {
          const grant = await result<Grant>(response);
          if (!grant.access_token || !grant.installation_id || !grant.session_id || !grant.account_id || !grant.device_id ||
              !(grant.expires_in > 0) || (!proof && this.token && this.token.session !== grant.session_id))
            throw new Error();
          localStorage.setItem(INSTALLATION, grant.installation_id);
          await write(proof ? reset("active") : { ...state, mode: "active" });
          await this.reconcile();
          const owner = { account: grant.account_id, device: grant.device_id };
          settled = true;
          this.token = undefined;
          if (await this.finishForgetting(owner, grant.access_token)) return;
          if (proof) await this.removeRevoked(owner, grant.access_token);
          this.token = { ...owner, value: grant.access_token, session: grant.session_id,
            until: Date.now() + grant.expires_in * 1000 - 15_000 };
          this.show("Signed in");
        }
        settled = true;
      } catch (error) {
        if (settled) throw error;
        // Fetch (including response body) has settled. Never retry an uncertain rotation.
        this.token = undefined;
        await write(reset("required"));
        await this.reconcile();
        throw new Error(op.startsWith("logout") ? "Logout unconfirmed. Sign in again." :
          "Response lost. Sign in again.");
      } finally {
        clearTimeout(timer);
      }
    });
  }

  private async access() {
    const generation = this.generation;
    if (generation !== (await this.reconcile()).generation) throw changed();
    if (!this.token || this.token.until <= Date.now()) await this.refresh();
    if ((await this.reconcile()).generation !== generation || !this.token) throw changed();
    return this.token.value;
  }

  async request<T>(path: string, init: ApiRequest = {}): Promise<T> {
    if (path.startsWith("/auth/")) throw new Error("Use the authentication coordinator.");
    const generation = this.generation;
    const token = await this.access();
    let response = await send(path, init, token);
    if (generation !== (await this.reconcile()).generation) throw changed();
    // Only repeat a read once. Never replay a mutation.
    if (response.status === 401 && (init.method ?? "GET") === "GET") {
      if (this.token?.value === token) await this.refresh();
      if (generation !== (await this.reconcile()).generation) throw changed();
      response = await send(path, init, await this.access());
    }
    const data = await result<T>(response);
    if (generation !== (await this.reconcile()).generation) throw changed();
    return data;
  }
}
