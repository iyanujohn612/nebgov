//! Fuzz allocation routing and withdrawal bookkeeping across two adapters.

#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use soroban_sdk::{testutils::{Address as _, Ledger as _}, token::StellarAssetClient, Address, Env};
use sorogov_treasury_strategies::{adapters::mock_adapter::MockAdapter, TreasuryStrategiesContract, TreasuryStrategiesContractClient};

#[derive(Arbitrary, Debug)]
struct Input { first: u16, second: u16, withdraw: u16, cooldown: u8 }

fuzz_target!(|input: Input| {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let treasury = Address::generate(&env);
    let sac_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(sac_admin).address();
    let sac = StellarAssetClient::new(&env, &token);
    sac.mint(&treasury, &1_000_000);
    let id = env.register(TreasuryStrategiesContract, ());
    let client = TreasuryStrategiesContractClient::new(&env, &id);
    client.initialize(&admin, &treasury);
    let cooldown = u32::from(input.cooldown % 8);
    let first_strategy = client.register_strategy(&admin, &env.register(MockAdapter, ()), &token, &10_000, &cooldown);
    let second_strategy = client.register_strategy(&admin, &env.register(MockAdapter, ()), &token, &10_000, &cooldown);
    for amount in [i128::from(input.first % 10_000), i128::from(input.second % 10_000)] { if amount > 0 { let _ = client.try_deposit(&treasury, &token, &amount); } }
    let a = client.get_allocation(&first_strategy).amount;
    let b = client.get_allocation(&second_strategy).amount;
    assert!(a >= 0 && b >= 0);
    assert_eq!(a + b, client.get_total_value(&token));
    let requested = i128::from(input.withdraw % 10_000);
    if requested > 0 { if let Ok(Ok(withdrawal)) = client.try_request_withdrawal(&treasury, &first_strategy, &requested) { env.ledger().with_mut(|l| l.sequence_number += cooldown + 1); let before = sac.balance(&treasury); let _ = client.try_claim_withdrawal(&withdrawal); assert!(sac.balance(&treasury) - before <= requested); } }
});
