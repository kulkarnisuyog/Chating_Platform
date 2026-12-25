import {
  type ClientState, type MlsContext, type MlsMessage,
  createApplicationMessage, createCommit, createGroup, decode, defaultCredentialTypes,
  encode, generateKeyPackage, getCiphersuiteImpl, joinGroup, mlsMessageDecoder,
  mlsMessageEncoder, processKeyPackage, processMessage, protocolVersions,
  unsafeTestingAuthenticationService, wireformats, zeroOutUint8Array,
  CryptoError, CryptoVerificationError, ValidationError, defaultProposalTypes,
} from "ts-mls";
import { type ClientFactory, type TemporaryClient, Rejected } from "./client";
import { roundTrip } from "./roundtrip";

export const suite = () => getCiphersuiteImpl("MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519");

function parse(bytes: Uint8Array): MlsMessage {
  const message = decode(mlsMessageDecoder, bytes);
  if (!message || message.version !== protocolVersions.mls10) throw new Rejected();
  return message;
}

// Exactly one group per synthetic client, with sequential operations only.
// No identity verification. Never import this test adapter into the application.
export const temporaryClient: ClientFactory = async identity => {
  const context: MlsContext = {
    cipherSuite: await suite(),
    authService: unsafeTestingAuthenticationService,
  };
  const { publicPackage, privatePackage } = await generateKeyPackage({
    cipherSuite: context.cipherSuite,
    credential: { credentialType: defaultCredentialTypes.basic, identity: new TextEncoder().encode(identity) },
  });
  let state: ClientState | undefined;
  const allocations: Uint8Array[] = [];
  let disposed = false;

  function advance(result: { newState: ClientState; consumed: Uint8Array[] }) {
    state = result.newState;
    result.consumed.forEach(zeroOutUint8Array);
  }

  const client: TemporaryClient = {
    keyPackage: encode(mlsMessageEncoder, {
      version: protocolVersions.mls10, wireformat: wireformats.mls_key_package, keyPackage: publicPackage,
    }),
    async invite(recipient) {
      if (disposed || state) throw new Error("Expected a fresh creator");
      return (await client.add(recipient)).welcome;
    },
    async add(recipient) {
      if (disposed) throw new Error("Disposed");
      const message = parse(recipient);
      if (message.wireformat !== wireformats.mls_key_package) throw new Rejected();
      const initial = state ?? await createGroup({
        context, groupId: crypto.getRandomValues(new Uint8Array(16)),
        keyPackage: publicPackage, privateKeyPackage: privatePackage,
      });
      const add = await processKeyPackage({ context, state: initial, keyPackage: message.keyPackage });
      const commit = await createCommit({
        context, state: initial, extraProposals: [add], ratchetTreeExtension: true,
      });
      if (!commit.welcome) throw new Error("Missing invitation");
      // Only one candidate exists in this local test. No distributed sequencing.
      advance(commit);
      return {
        commit: encode(mlsMessageEncoder, commit.commit),
        welcome: encode(mlsMessageEncoder, commit.welcome),
      };
    },
    async update() {
      if (!state) throw new Error("No active group");
      const change = await createCommit({ context, state });
      advance(change);
      return encode(mlsMessageEncoder, change.commit);
    },
    resume(mode) {
      if (!state) throw new Error("No active group");
      state = roundTrip(state, mode, allocations);
    },
    async remove(index) {
      if (!state) throw new Error("No active group");
      const change = await createCommit({
        context, state,
        extraProposals: [{proposalType: defaultProposalTypes.remove, remove: {removed: index}}],
      });
      advance(change);
      return encode(mlsMessageEncoder, change.commit);
    },
    async apply(bytes) {
      if (!state) throw new Error("No active group");
      const message = parse(bytes);
      if (message.wireformat !== wireformats.mls_private_message &&
          message.wireformat !== wireformats.mls_public_message) throw new Rejected();
      const change = await processMessage({
        state, context, message,
        callback: event => event.kind === "commit" ? "accept" : "reject",
      });
      if (change.kind !== "newState" || change.actionTaken !== "accept" ||
          change.newState.groupContext.epoch !== state.groupContext.epoch + 1n)
        throw new Error("Expected a single epoch change");
      advance(change);
    },
    async join(invitation) {
      if (disposed || state) throw new Error("Expected a fresh recipient");
      const message = parse(invitation);
      if (message.wireformat !== wireformats.mls_welcome) throw new Rejected();
      try {
        state = await joinGroup({
          context, welcome: message.welcome, keyPackage: publicPackage, privateKeys: privatePackage,
        });
      } catch (error) {
        if (error instanceof ValidationError || error instanceof CryptoVerificationError) throw new Rejected();
        throw error;
      }
    },
    async send(plaintext) {
      if (!state) throw new Error("No active group");
      const outgoing = await createApplicationMessage({ context, state, message: plaintext });
      advance(outgoing);
      return encode(mlsMessageEncoder, outgoing.message);
    },
    async receive(envelope) {
      if (!state) throw new Error("No active group");
      const message = parse(envelope);
      if (message.wireformat !== wireformats.mls_private_message) throw new Rejected();
      try {
        const incoming = await processMessage({ context, state, message });
        if (incoming.kind !== "applicationMessage") throw new Rejected();
        advance(incoming);
        return incoming.message;
      } catch (error) {
        // The pinned provider reports an authenticated decryption failure as CryptoError.
        if (error instanceof CryptoError && error.message === "AEAD decrypt failed") throw new Rejected();
        if (error instanceof ValidationError || error instanceof CryptoVerificationError) throw new Rejected();
        throw error;
      }
    },
    dispose() {
      disposed = true;
      state = undefined;
      allocations.forEach(zeroOutUint8Array);
      Object.values(privatePackage).forEach(zeroOutUint8Array);
    },
  };
  return client;
};
