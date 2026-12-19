# Token votes

`contracts/token-votes` exposes delegated voting power over a configured
SEP-41 token. `initialize(admin, token)` requires the admin's authorization;
`token()` and `admin()` expose its configuration. It is the governor's
snapshot voting-power source, not a general token implementation.

## Delegation and snapshots

`delegate(delegator, delegatee)` and `undelegate(delegator)` require the
delegator's authorization. `delegates(account)` returns the active delegate;
`get_votes(account)` returns current power. The contract records checkpoints
by ledger and `get_past_votes(account, ledger)` returns power at the requested
ledger, rejecting future ledgers. `get_past_total_supply(ledger)` provides
the corresponding supply snapshot. For example, query the proposal's snapshot
ledger rather than today's ledger when calculating historical voting power.

The delegation registry exposes histories, chains, profiles, received
delegations, and paginated delegators. The default chain-depth limit is one;
an authorized admin can change it with `set_delegation_depth_limit`. Cycle and
depth checks apply when delegations are changed. See the contract's
[`delegation_registry.rs`](../contracts/token-votes/src/delegation_registry.rs)
for the registry rules and [`split-delegation.md`](./split-delegation.md) for
split allocations.

## Signed permits

`delegate_by_sig` and `delegate_batch_by_sig` allow relayers to submit signed
delegation permits. Nonces, expiry, network/contract domain checks and optional
relayer whitelisting protect the flow. Owners can invalidate permits with
`invalidate_all_permits`; clients can query `nonce` and `is_nonce_used`. Native
Soroban authorization performs signature verification. See
[`delegation_sig.rs`](../contracts/token-votes/src/delegation_sig.rs) for the
exact permit encoding and checks.

## Retention and upgrades

The initial checkpoint retention period is 100,800 ledgers. The admin can
change it using `set_checkpoint_retention_period`; `prune_checkpoints` applies
the retention window and an optional active-proposal boundary. Pruning affects
what historical snapshots remain queryable, so choose the boundary with live
proposals in mind. The admin authorizes `upgrade(new_wasm_hash)`; review and
test the new WASM before invoking it.

## Events and errors

Signature delegation, permit invalidation, relayer whitelist updates and
upgrades emit `DelegatedBySig`, `PermitsInvalidated`,
`RelayerWhitelistUpdated`, and `GovernorUpgraded`, respectively; pruning
emits `pruned`. See [`events.rs`](../contracts/token-votes/src/events.rs) and
the contract entry points for topics and payloads. The authoritative
[`TokenVotesError`](../contracts/token-votes/src/error.rs) enum lists codes
10–28, including nonce reuse, expired permits, invalid domain, depth, split
allocation, future-ledger and initialization errors. `InvalidSignature` is
reserved: invalid signatures trap in the native authorization framework.
Some delegation invariants also trap rather than return a typed error.
