//! Fuzz council approval, cancellation, execution and membership invariants.

#![no_main]

use arbitrary::Arbitrary;
use libfuzzer_sys::fuzz_target;
use soroban_sdk::{testutils::Address as _, Address, Env, Vec};
use sorogov_guardian_council::{
    GuardianAction, GuardianCouncilContract, GuardianCouncilContractClient, MemberRotation,
};

#[derive(Arbitrary, Debug)]
enum Op {
    Propose { kind: u8, member: u8, other: u8, threshold: u8 },
    Approve { member: u8, action: u8 },
    Revoke { member: u8, action: u8 },
    Cancel { member: u8, action: u8 },
    Execute { action: u8 },
}

#[derive(Arbitrary, Debug)]
struct Input { threshold: u8, ops: Vec<Op> }

fuzz_target!(|input: Input| {
    let env = Env::default();
    env.mock_all_auths();
    let deployer = Address::generate(&env);
    let governor = Address::generate(&env);
    let members = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let id = env.register(GuardianCouncilContract, (deployer.clone(),));
    let client = GuardianCouncilContractClient::new(&env, &id);
    let member_vec = Vec::from_array(&env, members.clone());
    let threshold = 1 + u32::from(input.threshold) % members.len() as u32;
    client.initialize(&deployer, &member_vec, &threshold, &governor, &0);

    for op in input.ops.iter().take(64) {
        let current = client.get_members();
        if current.is_empty() { break; }
        let pick = |n: u8| current.get_unchecked(u32::from(n) % current.len());
        let count = client.get_action_count();
        match op {
            Op::Propose { kind, member, other, threshold } => {
                let action = match kind % 2 {
                    0 => GuardianAction::SetThreshold(1 + u32::from(*threshold) % current.len()),
                    _ => GuardianAction::RotateMember(MemberRotation { old: pick(*member), new: members[usize::from(*other) % members.len()].clone() }),
                };
                let _ = client.try_propose_action(&pick(*member), &action);
            }
            Op::Approve { member, action } if count > 0 => { let _ = client.try_approve_action(&pick(*member), &(u64::from(*action) % count)); }
            Op::Revoke { member, action } if count > 0 => { let _ = client.try_revoke_approval(&pick(*member), &(u64::from(*action) % count)); }
            Op::Cancel { member, action } if count > 0 => { let _ = client.try_cancel_action(&pick(*member), &(u64::from(*action) % count)); }
            Op::Execute { action } if count > 0 => { let action_id = u64::from(*action) % count; let _ = client.try_execute_action(&action_id); if client.get_action(&action_id).executed { assert!(client.try_execute_action(&action_id).is_err()); } }
            _ => {}
        }

        let live = client.get_members();
        assert!(!live.is_empty());
        assert!(client.get_threshold() >= 1 && client.get_threshold() <= live.len());
        for i in 0..live.len() { for j in (i + 1)..live.len() { assert_ne!(live.get_unchecked(i), live.get_unchecked(j)); } }
        for action_id in 0..client.get_action_count() { assert!(client.get_action(&action_id).approvals.len() <= live.len()); }
    }
});
