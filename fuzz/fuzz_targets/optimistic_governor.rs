#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use soroban_sdk::{testutils::Address as _, Address, Bytes, BytesN, Env, Symbol};
use sorogov_optimistic_governor::{OptimisticGovernorContract, OptimisticGovernorContractClient};

#[derive(Debug, Arbitrary)]
struct Input {
    challenge_window: u32,
    threshold_bps: u32,
    bond: i64,
    execution_window: u32,
}

fuzz_target!(|input: Input| {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let votes = Address::generate(&env);
    let bond_token = Address::generate(&env);
    let id = env.register(OptimisticGovernorContract, ());
    let client = OptimisticGovernorContractClient::new(&env, &id);
    let bond = i64::from(input.bond.unsigned_abs() as u32) as i128;
    let _ = client.try_initialize(
        &admin, &votes, &input.challenge_window, &input.threshold_bps,
        &bond, &bond_token, &input.execution_window,
    );
    let _ = client.try_propose(
        &admin, &Address::generate(&env), &Symbol::new(&env, "noop"),
        &Bytes::new(&env), &BytesN::from_array(&env, &[0u8; 32]),
    );
});
