//! One disposable client per process. No networking or persistent store.
use openmls::prelude::tls_codec::Deserialize;
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use std::io::{self, BufRead, Write};

const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const TEXT: &[u8] = "Frap-E 👋 नमस्ते".as_bytes();
const BINARY: &[u8] = &[0, 255, 128, 0, 42];

fn encode(message: MlsMessageOut) -> String {
    message
        .to_bytes()
        .unwrap()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn decode(hex: &str) -> MlsMessageIn {
    assert!(hex.is_ascii() && hex.len() % 2 == 0);
    let bytes: Vec<_> = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    MlsMessageIn::tls_deserialize_exact(bytes).unwrap()
}

fn main() {
    // Keep library errors and buffers out of Playwright/CI logs.
    std::panic::set_hook(Box::new(|info| {
        if let Some(at) = info.location() {
            eprintln!("OpenMLS test peer stopped at {at}");
        }
    }));
    let provider = &OpenMlsRustCrypto::default();
    let signer = &SignatureKeyPair::new(SUITE.signature_algorithm()).unwrap();
    signer.store(provider.storage()).unwrap();
    let identity = std::env::args().nth(1).unwrap();
    let credential = CredentialWithKey {
        credential: BasicCredential::new(identity.into_bytes()).into(),
        signature_key: signer.to_public_vec().into(),
    };
    let mut state: Option<MlsGroup> = None;
    for line in io::stdin().lock().lines() {
        let line = line.unwrap();
        let (action, frame) = line.split_once(' ').unwrap_or((&line, ""));
        let mut answer = String::from("ok");
        match action {
            "package" => {
                let package = KeyPackage::builder()
                    .build(SUITE, provider, signer, credential.clone())
                    .unwrap();
                answer = encode(package.into());
            }
            "add" => {
                let MlsMessageBodyIn::KeyPackage(kp) = decode(frame).extract() else {
                    panic!("Expected KeyPackage")
                };
                let verified = kp
                    .validate(provider.crypto(), ProtocolVersion::Mls10)
                    .unwrap();
                let group = state.get_or_insert_with(|| {
                    let config = MlsGroupCreateConfig::builder()
                        .ciphersuite(SUITE)
                        .use_ratchet_tree_extension(true)
                        .build();
                    MlsGroup::new(provider, signer, &config, credential.clone()).unwrap()
                });
                let (commit, welcome, _) =
                    group.add_members(provider, signer, &[verified]).unwrap();
                group.merge_pending_commit(provider).unwrap();
                answer = format!("{} {}", encode(commit), encode(welcome));
            }
            "join" => {
                assert!(state.is_none());
                let MlsMessageBodyIn::Welcome(welcome) = decode(frame).extract() else {
                    panic!("Expected Welcome")
                };
                let config = MlsGroupJoinConfig::builder()
                    .use_ratchet_tree_extension(true)
                    .build();
                let staged =
                    StagedWelcome::new_from_welcome(provider, &config, welcome, None).unwrap();
                state = Some(staged.into_group(provider).unwrap());
            }
            "remove" => {
                let group = state.as_mut().unwrap();
                let (commit, _, _) = group
                    .remove_members(provider, signer, &[LeafNodeIndex::new(2)])
                    .unwrap();
                group.merge_pending_commit(provider).unwrap();
                answer = encode(commit);
            }
            "text" | "binary" => {
                let data = if action == "text" { TEXT } else { BINARY };
                answer = encode(
                    state
                        .as_mut()
                        .unwrap()
                        .create_message(provider, signer, data)
                        .unwrap(),
                );
            }
            "apply" | "readText" | "readBinary" | "reject" => {
                let group = state.as_mut().unwrap();
                let msg = decode(frame).try_into_protocol_message().unwrap();
                let result = group.process_message(provider, msg);
                if action == "reject" {
                    match result {
                        Err(ProcessMessageError::ValidationError(
                            ValidationError::WrongGroupId
                            | ValidationError::WrongEpoch
                            | ValidationError::UnableToDecrypt(_),
                        )) => answer = "rejected".into(),
                        _ => panic!("Expected message validation failure"),
                    }
                } else {
                    match (action, result.unwrap().into_content()) {
                        ("apply", ProcessedMessageContent::StagedCommitMessage(change)) => {
                            group.merge_staged_commit(provider, *change).unwrap();
                        }
                        (
                            "readText" | "readBinary",
                            ProcessedMessageContent::ApplicationMessage(body),
                        ) => {
                            let expected = if action == "readText" { TEXT } else { BINARY };
                            assert!(body.into_bytes() == expected);
                        }
                        _ => panic!("Unexpected message type"),
                    }
                }
            }
            _ => panic!("Unknown command"),
        }
        println!("{answer}");
        io::stdout().flush().unwrap();
    }
}
