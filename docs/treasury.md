# Multisig Treasury

`contracts/treasury` is NebGov's governance-owned multisig execution account. A
proposal is submitted by an owner, approved by distinct owners, and executed
automatically once its threshold is reached. The configured governor can also
cancel pending proposals and operate budget streams.

## Lifecycle

Initialize the contract with an owner set, threshold, and governor:

```bash
stellar contract invoke --id "$TREASURY" --source "$ADMIN" --network testnet \
  -- initialize --admin "$ADMIN" --owners '["GOWNER1","GOWNER2"]' \
  --threshold 2 --governor "$GOVERNOR"
```

Owners call `submit` (or `submit_with_limit` when reserving a capped spend),
then each signer calls `approve`. The final approval dispatches the stored
contract call. An owner or the governor may call `cancel` before execution.

```bash
stellar contract invoke --id "$TREASURY" --source "$OWNER1" --network testnet \
  -- submit --proposer "$OWNER1" --target "$TARGET" --fn_name transfer --data "$CALLDATA"
stellar contract invoke --id "$TREASURY" --source "$OWNER2" --network testnet \
  -- approve --approver "$OWNER2" --tx_id 1
```

Events are `submit`, `approve`, `execute`, and `cancel`, each carrying the
proposal ID (and the approver for `approve`). Pending proposals have a ledger
expiry and cannot execute twice.

## Spending controls and batching

`submit_with_limit` checks the configured `max_single_transfer` and rolling
daily limit before creating a proposal. Governance configures those limits with
`set_spending_cap`; operators can inspect `get_spending_cap`,
`get_spent_this_period`, and `get_spending_remaining` before proposing a spend.

`batch_transfer` is a governor-authorized, all-or-nothing SEP-41 payment to a
list of recipients. It validates every positive amount and the token cap before
moving funds, then emits `bat_xfer` with the deterministic operation hash and
recipient count.

```bash
stellar contract invoke --id "$TREASURY" --source "$GOVERNOR" --network testnet \
  -- batch_transfer --caller "$GOVERNOR" --token "$TOKEN" \
  --recipients '[{"recipient":"GRECIPIENT","amount":1000000}]'
```

## Ownership, safety, and maintenance

Ownership transfer is two-step: the governor calls `propose_owner`, then the
new address calls `accept_ownership`. `slash_signer` removes a malicious owner,
records `slash`, and revokes their budget streams; `unslash_signer` restores a
previously slashed signer. `upgrade` is governor-authenticated and emits an
`Upgrade` event with old and new WASM hashes.

Budget streams (`create_stream`, `stream_spend`, `stream_batch_spend`, and
`revoke_stream`) allocate bounded recurring authority beneath the treasury.
They compose with `treasury-streams` for scheduled payments and with
`treasury-strategies` when governance routes idle treasury funds to approved
yield adapters. The governor and timelock should own the treasury in production:
the governor approves policy, the timelock supplies delay, and the treasury
executes the final value transfer.

## Errors

Contract calls use typed `TreasuryError` values. Important failures include
`NotInitialized`, `NotAnOwner`, `Unauthorized`, `InvalidOwners`,
`InvalidThreshold`, `AlreadyApproved`, `InvalidTxState`, `TxExpired`,
`SingleTransferExceeded`, `DailyLimitExceeded`, `EmptyRecipients`,
`SpendingCapExceeded`, and `ArithmeticOverflow`. SDK callers receive matching
`TreasuryErrorCode` values, so clients should handle error codes rather than
matching panic text.
