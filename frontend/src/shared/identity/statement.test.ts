import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { statement } from "./statement";

it("matches the API's registration bytes and Ed25519 signatures", async () => {
  const vectors = JSON.parse(readFileSync("registration.json", "utf8"));
  expect(vectors.length).toBeGreaterThan(1);
  for (const v of vectors) {
    const message = statement(v.input.origin, v.input);
    expect(new TextDecoder().decode(message)).toBe(v.statement);
    const key = await crypto.subtle.importKey("raw", Buffer.from(v.input.public_key, "hex"),
      "Ed25519", false, ["verify"]);
    const signature = Buffer.from(v.signature, "hex");
    expect(await crypto.subtle.verify("Ed25519", key, signature, message)).toBe(true);
    message[1] ^= 1;
    expect(await crypto.subtle.verify("Ed25519", key, signature, message)).toBe(false);
  }
});
