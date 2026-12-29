// Synthetic compile probe only. Expose a length, never key material.
use openmls::prelude::*;
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;

#[unsafe(no_mangle)]
pub extern "C" fn package_length() -> usize {
    let provider = OpenMlsRustCrypto::default();
    let suite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
    let signer = SignatureKeyPair::new(suite.signature_algorithm()).unwrap();
    let credential = CredentialWithKey {
        credential: BasicCredential::new(b"synthetic".to_vec()).into(),
        signature_key: signer.to_public_vec().into(),
    };
    let kp = KeyPackage::builder().build(suite, &provider, &signer, credential).unwrap();
    MlsMessageOut::from(kp).to_bytes().unwrap().len()
}
