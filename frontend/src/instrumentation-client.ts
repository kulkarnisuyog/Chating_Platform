// Turbopack assigns string URLs for lazy chunks during client-side navigation.
// Only convert that one sink and the immutable, local build output namespace.
// No HTML, inline script, worker, arbitrary path or third-party URL conversion.
type ScriptPolicy = { createScriptURL(value: string, type: string, sink: string): string };
const { trustedTypes } = window as Window & {
  trustedTypes?: { createPolicy(name: string, policy: ScriptPolicy): unknown };
};
trustedTypes?.createPolicy("default", {
  createScriptURL(value: string, _type: string, sink: string) {
    if (sink !== "HTMLScriptElement src" || !/^\/_next\/static\/chunks\/[a-zA-Z0-9_-]+\.js$/.test(value)) {
      throw new TypeError("Only local application chunks are allowed");
    }
    // Turbopack identifies registered chunks by the original relative path.
    return value;
  },
});
