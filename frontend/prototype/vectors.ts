import { decode, encode, makeKeyPackageRef, mlsMessageDecoder, mlsMessageEncoder, wireformats } from "ts-mls";
import { suite } from "./adapter";
import data from "./frames.json";

function binary(hex: string) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error("Invalid fixture");
  return Uint8Array.from(hex.match(/../g)!, byte => parseInt(byte, 16));
}

function same(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export async function checkVectors() {
  const formats = [5, 3, 4, 2, 1, 1, 1]; // RFC 9420 MLSMessage wire formats
  let checked = 0;
  for (const row of data.frames) {
    for (const [i, hex] of row.entries()) {
      const bytes = binary(hex);
      const decoded = decode(mlsMessageDecoder, bytes);
      if (!decoded || decoded.version !== 1 || decoded.wireformat !== formats[i] ||
          !same(encode(mlsMessageEncoder, decoded), bytes)) throw new Error("Wire vector mismatch");
      checked++;
    }
  }
  const kp = decode(mlsMessageDecoder, binary(data.key_package));
  const invitation = decode(mlsMessageDecoder, binary(data.welcome));
  if (kp?.wireformat !== wireformats.mls_key_package ||
      invitation?.wireformat !== wireformats.mls_welcome) throw new Error("Invalid reference fixture");
  const implementation = await suite();
  const reference = await makeKeyPackageRef(kp.keyPackage, implementation.hash);
  if (invitation.welcome.cipherSuite !== implementation.id ||
      !invitation.welcome.secrets.some(entry => same(reference, entry.newMember)))
    throw new Error("KeyPackageRef mismatch");
  return checked;
}
