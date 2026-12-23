// Build-only. Fetch immutable MLS working-group test data, check digests in
// memory and select public wire fields only. Never save the source JSON.
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";

const revision = "66e31c515528f7e69c4ad440fcedb733f4b0bf33";
async function vectors(file, digest) {
  const url = "https://raw.githubusercontent.com/mlswg/mls-implementations/" + revision +
    "/test-vectors/" + file + ".json";
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error("Vector fetch failed for " + file);
  const bytes = await response.bytes();
  if (createHash("sha256").update(bytes).digest("hex") !== digest) throw new Error("Unexpected vector bytes");
  return JSON.parse(new TextDecoder().decode(bytes));
}

const messages = await vectors("messages", "b194abe1561995223482dbad51c180146920dc2f637e74d01e07a388308791fb");
const invites = await vectors("welcome", "06be9d5c99817ef2545e4b15b8e73fd9b604685a8e55b59ca168eda98e236502");
const { key_package, welcome } = invites.find(v => v.cipher_suite === 1);
const frames = messages.map(m => [
  m.mls_key_package, m.mls_welcome, m.mls_group_info, m.private_message,
  m.public_message_application, m.public_message_proposal, m.public_message_commit,
]);
if (frames.length !== 300) throw new Error("Unexpected vector count");
await writeFile("frames.json", JSON.stringify({ frames, key_package, welcome }));
