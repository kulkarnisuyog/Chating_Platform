// Browser-only conformance checks. No test state, keys or transcripts leave the page.
import {
  type ClientState, type MlsContext, type MlsFramedMessage, createCommit, createGroup,
  createGroupInfoWithExternalPubAndRatchetTree, defaultCredentialTypes, defaultProposalTypes,
  generateKeyPackage, generateKeyPackageWithKey, joinGroup, joinGroupExternal, processKeyPackage,
  processMessage, unsafeTestingAuthenticationService,
  zeroOutUint8Array,
} from "ts-mls";
import { suite } from "./adapter";

// RFC 9420 sections 7.5 and 12.4.1. A successful API rejection alone does
// not establish that the sender used fresh path material. Observe the public
// provider boundary for this commit only. Forward every operation unchanged.
// WeakSet tracks object identity without reading, copying or retaining keys.
function observePath(context: MlsContext) {
  const { cipherSuite } = context;
  const { kdf } = cipherSuite;
  const outputs = new WeakSet<Uint8Array>();
  const label = new TextEncoder().encode("MLS 1.0 path");
  let used = false;
  const observed = {
    size: kdf.size,
    async expand(...args: Parameters<typeof kdf.expand>) {
      const info = args[1];
      const output = await kdf.expand(...args);
      // KDFLabel starts with a uint16 length, then a length-prefixed label.
      if (info[2] === label.length && label.every((b, i) => info[i + 3] === b)) outputs.add(output);
      return output;
    },
    extract(...args: Parameters<typeof kdf.extract>) {
      if (outputs.has(args[1])) used = true;
      return kdf.extract(...args);
    },
  };
  return {
    context: { ...context, cipherSuite: { ...cipherSuite, kdf: observed } },
    assertUsed() {
      if (!used) throw new Error("Commit did not use fresh path output at the provider boundary");
    },
  };
}

const credential = (name: string) => ({
  credentialType: defaultCredentialTypes.basic,
  identity: new TextEncoder().encode(name),
});

// Require a successful, explicit removal transition. No exceptions (including
// a failed decrypt of a newer application frame) can satisfy this assertion.
async function excluded(context: MlsContext, previous: ClientState, message: MlsFramedMessage, current: ClientState) {
  const oldEpoch = previous.groupContext.epoch;
  const result = await processMessage({ context, state: previous, message, callback: () => "accept" });
  if (result.kind !== "newState" || result.actionTaken !== "accept" ||
      result.newState.groupActiveState.kind !== "removedFromGroup" ||
      result.newState.groupContext.epoch !== oldEpoch ||
      result.newState.keySchedule.epochAuthenticator.every((b, i) =>
        b === current.keySchedule.epochAuthenticator[i]))
    throw new Error("Former member must be removed without acquiring the next epoch");
}

export async function singleton(scenario: string) {
  const cipherSuite = await suite();
  const context = { cipherSuite, authService: unsafeTestingAuthenticationService };
  const alice = await generateKeyPackage({ cipherSuite, credential: credential("alice") });
  const bob = await generateKeyPackage({ cipherSuite, credential: credential("bob") });
  const packages = [alice, bob];
  try {
    const one = await createGroup({
      context, groupId: crypto.getRandomValues(new Uint8Array(16)),
      keyPackage: alice.publicPackage, privateKeyPackage: alice.privatePackage,
    });
    if (one.ratchetTree.length !== 1) throw new Error("Expected one member");
    const proof = observePath(context);
    if (scenario === "singleton removal") {
      const add = await processKeyPackage({ context, state: one, keyPackage: bob.publicPackage });
      const two = await createCommit({ context, state: one, extraProposals: [add], ratchetTreeExtension: true });
      if (!two.welcome) throw new Error("No invitation");
      const previous = await joinGroup({
        context, welcome: two.welcome.welcome, keyPackage: bob.publicPackage, privateKeys: bob.privatePackage,
      });
      const removed = await createCommit({
        context: proof.context, state: two.newState,
        extraProposals: [{ proposalType: defaultProposalTypes.remove, remove: { removed: 1 } }],
      });
      const next = removed.newState;
      if (next.ratchetTree.length !== 1 || next.groupContext.epoch !== previous.groupContext.epoch + 1n)
        throw new Error("Expected removal to leave the committer alone");
      await excluded(context, previous, removed.commit, next);
    } else {
      const resync = scenario === "singleton external resync";
      const groupInfo = await createGroupInfoWithExternalPubAndRatchetTree(one, [], cipherSuite);
      const entrant = resync ? await generateKeyPackageWithKey({
        credential: credential("alice"), cipherSuite,
        signatureKeyPair: {
          publicKey: alice.publicPackage.leafNode.signaturePublicKey,
          signKey: alice.privatePackage.signaturePrivateKey,
        },
      }) : bob;
      if (resync) packages.push(entrant);
      const joined = await joinGroupExternal({
        context: proof.context, groupInfo, keyPackage: entrant.publicPackage,
        privateKeys: entrant.privatePackage, resync,
      });
      if (joined.newState.groupContext.epoch !== one.groupContext.epoch + 1n ||
          joined.newState.ratchetTree.length !== (resync ? 1 : 3)) throw new Error("Wrong external transition");
      if (resync) await excluded(context, one, joined.commit, joined.newState);
      else {
        const result = await processMessage({ context, state: one, message: joined.commit, callback: () => "accept" });
        if (result.kind !== "newState" || result.actionTaken !== "accept" ||
            !result.newState.keySchedule.epochAuthenticator.every((b, i) =>
              b === joined.newState.keySchedule.epochAuthenticator[i])) throw new Error("External join mismatch");
      }
    }
    proof.assertUsed();
    return 1;
  } finally {
    for (const item of packages) Object.values(item.privatePackage).forEach(zeroOutUint8Array);
  }
}
