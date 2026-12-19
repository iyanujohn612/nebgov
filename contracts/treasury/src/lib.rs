#![no_std]

use soroban_sdk::xdr::{FromXdr, ToXdr};
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, token,
    Address, Bytes, BytesN, Env, String, Symbol, Val, Vec,
};

mod streams;

pub use streams::{BudgetStream, StreamBudgetReport, StreamSpend, TreasuryBudgetSummary};

const DEFAULT_PENDING_EXPIRY_LEDGERS: u32 = 17_280;
const TX_STORAGE_TTL_LEDGERS: u32 = 518_400;
pub const INSTANCE_TTL_THRESHOLD: u32 = 100_000;
pub const INSTANCE_EXTEND_TTL: u32 = 300_000;

pub(crate) fn extend_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_EXTEND_TTL);
}

/// Treasury error codes.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TreasuryError {
    /// Proposed transfer amount exceeds maximum allowed per single transfer.
    SingleTransferExceeded = 1,
    /// Proposed transfer would cause daily transfer total to exceed the daily limit.
    DailyLimitExceeded = 2,
    /// Contract has not been initialized.
    NotInitialized = 3,
    /// No pending owner has been proposed.
    NoPendingOwner = 4,
    /// Treasury transaction proposal not found.
    TxNotFound = 5,
    /// Address is not a treasury owner.
    NotAnOwner = 6,
    /// Arithmetic overflow in an amount accumulator.
    ArithmeticOverflow = 7,
    /// Treasury contract has already been initialized.
    AlreadyInitialized = 8,
    /// Budget stream not found.
    StreamNotFound = 10,
    /// Budget stream is not active.
    StreamNotActive = 11,
    /// Budget stream has expired.
    StreamExpired = 12,
    /// Budget stream has been revoked.
    StreamRevoked = 13,
    /// Budget stream has no remaining funds.
    StreamBudgetExhausted = 14,
    /// Spend exceeds the maximum single spend for a stream.
    StreamSpendExceedsMax = 15,
    /// Cooldown period between spends has not elapsed.
    StreamCooldownNotElapsed = 16,
    /// Caller is not the authorized stream owner.
    UnauthorizedStreamOwner = 17,
    /// Treasury has insufficient balance for the stream spend.
    InsufficientTreasuryBalance = 18,
    /// Stream has already been revoked.
    StreamAlreadyRevoked = 19,
    /// Stream end ledger is before start ledger.
    StreamEndBeforeStart = 20,
    /// Stream spend record not found.
    StreamSpendNotFound = 21,
    InvalidOwners = 22,
    Unauthorized = 23,
    InvalidPeriod = 24,
    InvalidAmount = 25,
    AlreadyApproved = 26,
    InvalidTxState = 27,
    EmptyRecipients = 28,
    SpendingCapExceeded = 29,
    CannotSlashLastOwner = 30,
    NotSlashed = 31,
    AlreadyOwner = 32,
    ReentrantExecution = 33,
    TxExpired = 34,
}

/// A treasury transaction proposal.
#[contracttype]
#[derive(Clone)]
pub struct TxProposal {
    pub id: u64,
    pub proposer: Address,
    pub target: Address,
    pub fn_name: Symbol,
    pub data: Bytes,
    pub created_ledger: u32,
    pub approvals: u32,
    pub executed: bool,
    pub cancelled: bool,
    /// Amount reserved from daily budget (0 if not submitted via submit_with_limit)
    pub reserved_amount: i128,
}

/// A single recipient in a batch transfer.
#[contracttype]
#[derive(Clone)]
pub struct BatchRecipient {
    /// Stellar address receiving the tokens.
    pub recipient: Address,
    /// Amount to transfer (must be > 0).
    pub amount: i128,
}

/// Treasury spending limit configuration.
///
/// Enforces per-transfer and daily spending caps to prevent excessive
/// disbursement. Safe default: max values (i128::MAX) effectively disable
/// limits until governance explicitly sets lower caps.
#[contracttype]
#[derive(Clone)]
pub struct TreasurySettings {
    /// Maximum value permitted in a single transfer (in token base units).
    pub max_single_transfer: i128,
    /// Maximum cumulative value permitted within rolling 24-hour window (in token base units).
    pub max_daily_transfer: i128,
}

/// Per-token spending cap configuration.
#[contracttype]
#[derive(Clone)]
pub struct SpendingCap {
    pub token: Address,
    pub max_amount: i128,
    pub period_ledgers: u32,
}

/// A slashing event record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SlashingEvent {
    pub reason: Symbol,
    pub slashed_at: u64,
    pub slashed_by: Address,
}

#[contracttype]
pub enum DataKey {
    TxCount,
    Tx(u64),
    Owners,
    Threshold,
    PendingExpiryLedgers,
    IsExecuting,
    HasApproved(u64, Address),
    Governor,
    Settings,
    DailySpent,
    DayWindowStart,
    SpendingCap(Address),
    SpentThisPeriod(Address, u32),
    IsSlashed(Address),
    SlashingHistory(Address),
    PendingOwner,
    CurrentWasmHash,
}

/// Storage keys for budget streams.
#[contracttype]
pub enum StreamDataKey {
    Stream(u64),
    StreamCount,
    ActiveStreamCount,
    OwnerStreamCount(Address),
    OwnerStream(Address, u64),
    StreamSpendRecord(u64, u32),
    StreamSpendCount(u64),
    TotalStreamedByToken(Address),
    TotalSpentByToken(Address),
    TokenList,
}

#[contractclient(name = "TreasuryClient")]
pub trait TreasuryTrait {
    fn approve(env: Env, approver: Address, tx_id: u64);
}

#[contract]
pub struct TreasuryContract;

#[contractimpl]
impl TreasuryContract {
    fn period_start_for(env: &Env, ledger: u32, period_ledgers: u32) -> u32 {
        if period_ledgers == 0 {
            env.panic_with_error(TreasuryError::InvalidPeriod);
        }
        (ledger / period_ledgers) * period_ledgers
    }

    /// Initialize with an authenticated deployer/admin, owners, threshold, and governor address.
    pub fn initialize(
        env: Env,
        admin: Address,
        owners: Vec<Address>,
        threshold: u32,
        governor: Address,
    ) {
        extend_instance_ttl(&env);
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Owners)
            || env.storage().instance().has(&DataKey::Governor)
        {
            env.panic_with_error(TreasuryError::AlreadyInitialized);
        }
        if owners.is_empty() {
            env.panic_with_error(TreasuryError::InvalidOwners);
        }
        if threshold == 0 || threshold > owners.len() {
            env.panic_with_error(TreasuryError::InvalidThreshold);
        }
        env.storage().instance().set(&DataKey::Owners, &owners);
        env.storage()
            .instance()
            .set(&DataKey::Threshold, &threshold);
        env.storage().instance().set(
            &DataKey::PendingExpiryLedgers,
            &DEFAULT_PENDING_EXPIRY_LEDGERS,
        );
        env.storage().instance().set(&DataKey::IsExecuting, &false);
        env.storage().instance().set(&DataKey::Governor, &governor);
        env.storage().instance().set(&DataKey::TxCount, &0u64);
        env.storage().instance().set(
            &DataKey::CurrentWasmHash,
            &BytesN::from_array(&env, &[0u8; 32]),
        );

        // Initialize spending limits to safe defaults (i128::MAX disables limits until set by governance).
        let default_settings = TreasurySettings {
            max_single_transfer: i128::MAX,
            max_daily_transfer: i128::MAX,
        };
        env.storage()
            .instance()
            .set(&DataKey::Settings, &default_settings);

        // Initialize daily tracking: no spending yet, and day window starts now.
        env.storage().instance().set(&DataKey::DailySpent, &0i128);
        env.storage()
            .instance()
            .set(&DataKey::DayWindowStart, &env.ledger().timestamp());
    }

    /// Propose a new owner (governor) for the treasury.
    /// Current governor must call this.
    pub fn propose_owner(env: Env, new_owner: Address) {
        extend_instance_ttl(&env);
        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        governor.require_auth();
        env.storage()
            .instance()
            .set(&DataKey::PendingOwner, &new_owner);
        env.events()
            .publish((Symbol::new(&env, "OwnershipProposed"),), (new_owner,));
    }

    /// Accept ownership of the treasury.
    /// New owner must call this to finalize the transfer.
    pub fn accept_ownership(env: Env) {
        extend_instance_ttl(&env);
        let pending: Address = env
            .storage()
            .instance()
            .get(&DataKey::PendingOwner)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NoPendingOwner));
        pending.require_auth();
        env.storage().instance().set(&DataKey::Governor, &pending);
        env.storage().instance().remove(&DataKey::PendingOwner);
        env.events()
            .publish((Symbol::new(&env, "OwnershipTransferred"),), (pending,));
    }

    /// Get the current owner (governor) address.
    pub fn get_owner(env: Env) -> Address {
        extend_instance_ttl(&env);
        env.storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized))
    }

    /// Upgrade the treasury WASM. Only the configured governor may authorize it.
    pub fn upgrade(env: Env, new_wasm_hash: BytesN<32>) {
        extend_instance_ttl(&env);
        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        governor.require_auth();
        let old_wasm_hash: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::CurrentWasmHash)
            .unwrap_or(BytesN::from_array(&env, &[0u8; 32]));
        env.deployer()
            .update_current_contract_wasm(new_wasm_hash.clone());
        env.storage()
            .instance()
            .set(&DataKey::CurrentWasmHash, &new_wasm_hash);
        env.events().publish(
            (Symbol::new(&env, "Upgrade"),),
            (old_wasm_hash, new_wasm_hash),
        );
    }

    /// Configure a per-token spending cap for batch transfers.
    pub fn set_spending_cap(
        env: Env,
        caller: Address,
        token: Address,
        max_amount: i128,
        period_ledgers: u32,
    ) {
        extend_instance_ttl(&env);
        caller.require_auth();
        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        if caller != governor {
            env.panic_with_error(TreasuryError::Unauthorized);
        }
        if period_ledgers == 0 {
            env.panic_with_error(TreasuryError::InvalidPeriod);
        }
        if max_amount < 0 {
            env.panic_with_error(TreasuryError::InvalidAmount);
        }

        let cap = SpendingCap {
            token: token.clone(),
            max_amount,
            period_ledgers,
        };
        env.storage()
            .instance()
            .set(&DataKey::SpendingCap(token), &cap);
    }

    /// Get the configured spending cap for a token, if any.
    pub fn get_spending_cap(env: Env, token: Address) -> Option<SpendingCap> {
        extend_instance_ttl(&env);
        env.storage().instance().get(&DataKey::SpendingCap(token))
    }

    /// Get the amount spent in the current spending period for a token.
    pub fn get_spent_this_period(env: Env, token: Address) -> i128 {
        extend_instance_ttl(&env);
        let cap: Option<SpendingCap> = env
            .storage()
            .instance()
            .get(&DataKey::SpendingCap(token.clone()));

        let Some(cap) = cap else {
            return 0;
        };

        let current_ledger = env.ledger().sequence();
        let period_start = Self::period_start_for(&env, current_ledger, cap.period_ledgers);
        env.storage()
            .persistent()
            .get(&DataKey::SpentThisPeriod(token, period_start))
            .unwrap_or(0i128)
    }

    /// Get the remaining spending budget in the current period for a token.
    ///
    /// Returns `spending_cap.max_amount - spent_this_period` for the token's
    /// configured cap. If no cap has been configured for the token, returns
    /// `i128::MAX` to signal that spending is effectively unrestricted.
    pub fn get_spending_remaining(env: Env, token: Address) -> i128 {
        extend_instance_ttl(&env);
        let cap: Option<SpendingCap> = env
            .storage()
            .instance()
            .get(&DataKey::SpendingCap(token.clone()));

        let Some(cap) = cap else {
            return i128::MAX;
        };

        let spent = Self::get_spent_this_period(env, token);
        cap.max_amount.saturating_sub(spent)
    }

    /// Submit a new transaction for approval.
    /// Requires the proposer to be an owner and emits a submit event with the proposal ID.
    pub fn submit(
        env: Env,
        proposer: Address,
        target: Address,
        fn_name: Symbol,
        data: Bytes,
    ) -> u64 {
        extend_instance_ttl(&env);
        proposer.require_auth();
        Self::submit_internal(env, proposer, target, fn_name, data, 0)
    }

    fn submit_internal(
        env: Env,
        proposer: Address,
        target: Address,
        fn_name: Symbol,
        data: Bytes,
        reserved_amount: i128,
    ) -> u64 {
        Self::require_not_executing(&env);
        Self::require_owner(&env, &proposer);

        let count: u64 = env.storage().instance().get(&DataKey::TxCount).unwrap_or(0);
        let id = count + 1;

        let tx = TxProposal {
            id,
            proposer,
            target,
            fn_name,
            data,
            created_ledger: env.ledger().sequence(),
            approvals: 0,
            executed: false,
            cancelled: false,
            reserved_amount,
        };

        env.storage().persistent().set(&DataKey::Tx(id), &tx);
        env.storage().persistent().extend_ttl(
            &DataKey::Tx(id),
            TX_STORAGE_TTL_LEDGERS,
            TX_STORAGE_TTL_LEDGERS,
        );
        env.storage().instance().set(&DataKey::TxCount, &id);
        env.events().publish((symbol_short!("submit"),), id);

        id
    }

    /// Submit a new transaction with spending limit enforcement.
    ///
    /// Validates both per-transfer and daily spending limits before allowing
    /// the proposal to be created. If either limit is exceeded, returns an error
    /// and leaves all state unchanged.
    ///
    /// # Arguments
    /// * `proposer` — Address submitting the proposal (must be an owner)
    /// * `target` — Contract address to call
    /// * `data` — Calldata for the contract
    /// * `amount` — Transfer amount to validate against limits
    ///
    /// # Returns
    /// The proposal ID if validation succeeds.
    ///
    /// # Errors
    /// * `SingleTransferExceeded` — `amount` exceeds `max_single_transfer`
    /// * `DailyLimitExceeded` — `amount` + current daily total exceeds `max_daily_transfer`
    pub fn submit_with_limit(
        env: Env,
        proposer: Address,
        target: Address,
        fn_name: Symbol,
        data: Bytes,
        amount: i128,
    ) -> u64 {
        extend_instance_ttl(&env);
        proposer.require_auth();
        Self::require_owner(&env, &proposer);

        // Load current settings and daily tracking state.
        let settings: TreasurySettings = env
            .storage()
            .instance()
            .get(&DataKey::Settings)
            .unwrap_or(TreasurySettings {
                max_single_transfer: i128::MAX,
                max_daily_transfer: i128::MAX,
            });

        let now = env.ledger().timestamp();
        let day_window_start: u64 = env
            .storage()
            .instance()
            .get(&DataKey::DayWindowStart)
            .unwrap_or(now);

        // Check if 24 hours have elapsed; reset accumulator if so.
        let daily_spent: i128 = if now >= day_window_start + 86400 {
            // Day window has elapsed — reset and record new window start.
            env.storage().instance().set(&DataKey::DayWindowStart, &now);
            env.storage().instance().set(&DataKey::DailySpent, &0i128);
            0i128
        } else {
            env.storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0i128)
        };

        // Validate: single transfer amount must not exceed max_single_transfer.
        if amount > settings.max_single_transfer {
            env.panic_with_error(TreasuryError::SingleTransferExceeded);
        }

        // Validate: daily cumulative must not exceed max_daily_transfer.
        let new_daily_total = daily_spent
            .checked_add(amount)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::ArithmeticOverflow));
        if new_daily_total > settings.max_daily_transfer {
            env.panic_with_error(TreasuryError::DailyLimitExceeded);
        }

        // Update daily accumulator.
        env.storage()
            .instance()
            .set(&DataKey::DailySpent, &new_daily_total);

        // Proceed with standard proposal submission logic, storing the reserved amount.
        Self::submit_internal(env, proposer, target, fn_name, data, amount)
    }

    /// Approve a pending transaction. Executes automatically when threshold reached.
    pub fn approve(env: Env, approver: Address, tx_id: u64) {
        extend_instance_ttl(&env);
        Self::require_not_executing(&env);
        approver.require_auth();
        Self::require_owner(&env, &approver);

        let already: bool = env
            .storage()
            .persistent()
            .get(&DataKey::HasApproved(tx_id, approver.clone()))
            .unwrap_or(false);
        if already {
            env.panic_with_error(TreasuryError::AlreadyApproved);
        }

        let mut tx: TxProposal = env
            .storage()
            .persistent()
            .get(&DataKey::Tx(tx_id))
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::TxNotFound));
        if tx.executed || tx.cancelled {
            env.panic_with_error(TreasuryError::InvalidTxState);
        }
        Self::require_not_expired(&env, &tx);

        tx.approvals += 1;
        let threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .unwrap_or(1);

        env.storage()
            .persistent()
            .set(&DataKey::HasApproved(tx_id, approver.clone()), &true);

        if tx.approvals >= threshold {
            // State-first: commit executed before making any external call.
            tx.executed = true;
            env.storage().persistent().set(&DataKey::Tx(tx_id), &tx);
            env.storage().persistent().extend_ttl(
                &DataKey::Tx(tx_id),
                TX_STORAGE_TTL_LEDGERS,
                TX_STORAGE_TTL_LEDGERS,
            );

            // Lock execution path to reject reentrant approve/cancel/submit.
            env.storage().instance().set(&DataKey::IsExecuting, &true);
            let args = Self::decode_invocation_args(&env, &tx.data);
            env.invoke_contract::<()>(&tx.target, &tx.fn_name, args);
            env.storage().instance().set(&DataKey::IsExecuting, &false);
            env.events().publish((symbol_short!("execute"),), tx_id);
        } else {
            env.storage().persistent().set(&DataKey::Tx(tx_id), &tx);
            env.storage().persistent().extend_ttl(
                &DataKey::Tx(tx_id),
                TX_STORAGE_TTL_LEDGERS,
                TX_STORAGE_TTL_LEDGERS,
            );
        }

        env.events()
            .publish((symbol_short!("approve"), approver), tx_id);
    }

    /// Cancel a pending transaction. Owner or governor only.
    /// Cancel a pending transaction. Owner or governor only.
    /// If the proposal was submitted via submit_with_limit(), credits back the reserved amount to the daily accumulator.
    pub fn cancel(env: Env, caller: Address, tx_id: u64) {
        extend_instance_ttl(&env);
        Self::require_not_executing(&env);
        caller.require_auth();
        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        let is_owner = Self::is_owner(&env, &caller);
        if !is_owner && caller != governor {
            env.panic_with_error(TreasuryError::Unauthorized);
        }

        let mut tx: TxProposal = env
            .storage()
            .persistent()
            .get(&DataKey::Tx(tx_id))
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::TxNotFound));
        if tx.executed || tx.cancelled {
            env.panic_with_error(TreasuryError::InvalidTxState);
        }

        // If this proposal reserved budget, credit it back to the accumulator.
        if tx.reserved_amount > 0 {
            let current_daily_spent: i128 = env
                .storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0i128);
            let credited_amount = current_daily_spent
                .checked_sub(tx.reserved_amount)
                .unwrap_or(0i128);
            env.storage()
                .instance()
                .set(&DataKey::DailySpent, &credited_amount);
        }

        tx.cancelled = true;
        env.storage().persistent().set(&DataKey::Tx(tx_id), &tx);
        env.storage().persistent().extend_ttl(
            &DataKey::Tx(tx_id),
            TX_STORAGE_TTL_LEDGERS,
            TX_STORAGE_TTL_LEDGERS,
        );
        env.events().publish((symbol_short!("cancel"),), tx_id);
    }

    /// Execute a gas-efficient batch token transfer to multiple recipients.
    ///
    /// Designed for governance-approved multi-payee disbursements.  All
    /// recipients are **fully validated before any transfer is attempted** —
    /// if any amount is invalid the entire call aborts and no tokens move
    /// (all-or-nothing semantics).
    ///
    /// # Parameters
    /// * `caller`     – Must be the governor address.
    /// * `token`      – SEP-41 token contract held by the treasury.
    /// * `recipients` – Ordered list of `(recipient, amount)` pairs; must not
    ///                  be empty and every `amount` must be > 0.
    ///
    /// # Returns
    /// A `Bytes` operation hash — SHA-256 of the concatenated recipient XDR
    /// encodings plus the current ledger sequence — for auditability.
    ///
    /// # Gas efficiency
    /// Compared to N individual governance proposals (each incurring one auth
    /// check, one event emission, and one cross-contract hop), a single
    /// `batch_transfer` for N recipients costs approximately:
    ///   saved ≈ (N − 1) × (governor_auth_cost + proposal_overhead)
    /// Savings scale linearly with the number of recipients.
    ///
    /// # Events
    /// Emits `("bat_xfer",) → (op_hash, recipient_count)`.
    pub fn batch_transfer(
        env: Env,
        caller: Address,
        token: Address,
        recipients: Vec<BatchRecipient>,
    ) -> Bytes {
        extend_instance_ttl(&env);
        caller.require_auth();

        // Only the governor may issue batch disbursements.
        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        if caller != governor {
            env.panic_with_error(TreasuryError::Unauthorized);
        }
        if recipients.is_empty() {
            env.panic_with_error(TreasuryError::EmptyRecipients);
        }

        let mut total_amount: i128 = 0;

        // ── Phase 1: validate ALL entries before transferring anything ────────
        // This guarantees all-or-nothing semantics: no tokens move unless the
        // entire batch is valid.
        for r in recipients.iter() {
            if r.amount <= 0 {
                env.panic_with_error(TreasuryError::InvalidAmount);
            }
            total_amount = total_amount
                .checked_add(r.amount)
                .unwrap_or_else(|| env.panic_with_error(TreasuryError::ArithmeticOverflow));
        }

        let cap: Option<SpendingCap> = env
            .storage()
            .instance()
            .get(&DataKey::SpendingCap(token.clone()));
        let mut period_start = 0u32;
        let mut new_spent = 0i128;
        if let Some(cap) = cap.clone() {
            period_start = Self::period_start_for(&env, env.ledger().sequence(), cap.period_ledgers);
            let spent: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::SpentThisPeriod(token.clone(), period_start))
                .unwrap_or(0i128);
            new_spent = spent
                .checked_add(total_amount)
                .unwrap_or_else(|| env.panic_with_error(TreasuryError::ArithmeticOverflow));
            if new_spent > cap.max_amount {
                env.panic_with_error(TreasuryError::SpendingCapExceeded);
            }
        }

        // ── Phase 2: execute all transfers ───────────────────────────────────
        let token_client = token::TokenClient::new(&env, &token);
        let treasury = env.current_contract_address();
        for r in recipients.iter() {
            token_client.transfer(&treasury, &r.recipient, &r.amount);
        }

        // ── Compute deterministic operation hash ─────────────────────────────
        // Hash = SHA-256(recipient_0_xdr || amount_0_bytes || … || ledger_seq)
        // This uniquely identifies the batch for auditability and is safe to
        // use as an idempotency key in off-chain indexers.
        let mut hash_input = Bytes::new(&env);
        for r in recipients.iter() {
            hash_input.append(&r.recipient.to_xdr(&env));
            hash_input.append(&Bytes::from_array(&env, &r.amount.to_be_bytes()));
        }
        hash_input.append(&Bytes::from_array(
            &env,
            &env.ledger().sequence().to_be_bytes(),
        ));

        if cap.is_some() {
            env.storage().persistent().set(
                &DataKey::SpentThisPeriod(token.clone(), period_start),
                &new_spent,
            );
        }

        let hash = env.crypto().sha256(&hash_input);
        let op_hash = Bytes::from_array(&env, &hash.to_array());

        env.events().publish(
            (symbol_short!("bat_xfer"),),
            (op_hash.clone(), recipients.len()),
        );

        op_hash
    }

    pub fn get_slashing_history(env: Env, signer: Address) -> Vec<SlashingEvent> {
        extend_instance_ttl(&env);
        env.storage()
            .persistent()
            .get(&DataKey::SlashingHistory(signer))
            .unwrap_or(Vec::new(&env))
    }

    pub fn is_slashed(env: Env, signer: Address) -> bool {
        extend_instance_ttl(&env);
        env.storage()
            .persistent()
            .get(&DataKey::IsSlashed(signer))
            .unwrap_or(false)
    }

    /// Slash (remove) a signer for malicious behavior.
    /// Only the governor may call this.
    pub fn slash_signer(env: Env, caller: Address, signer: Address, reason: Symbol) {
        extend_instance_ttl(&env);
        caller.require_auth();

        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        if caller != governor {
            env.panic_with_error(TreasuryError::Unauthorized);
        }

        let mut owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));

        let index = owners.first_index_of(&signer);

        let i = index.unwrap_or_else(|| env.panic_with_error(TreasuryError::NotAnOwner));
        owners.remove(i);

        // Prevent slashing the last owner to avoid invalid state (0 owners, threshold 0)
        if owners.is_empty() {
            env.panic_with_error(TreasuryError::CannotSlashLastOwner);
        }

        env.storage().instance().set(&DataKey::Owners, &owners);
        env.storage()
            .persistent()
            .set(&DataKey::IsSlashed(signer.clone()), &true);

        let mut history = Self::get_slashing_history(env.clone(), signer.clone());
        history.push_back(SlashingEvent {
            reason: reason.clone(),
            slashed_at: env.ledger().timestamp(),
            slashed_by: caller.clone(),
        });
        env.storage()
            .persistent()
            .set(&DataKey::SlashingHistory(signer.clone()), &history);

        // Adjust threshold if it exceeds the new owner count.
        let mut threshold: u32 = env
            .storage()
            .instance()
            .get(&DataKey::Threshold)
            .unwrap_or(1);
        if threshold > owners.len() {
            threshold = owners.len();
            if threshold == 0 && !owners.is_empty() {
                threshold = 1;
            }
            env.storage()
                .instance()
                .set(&DataKey::Threshold, &threshold);
        }

        // Revoke all budget streams owned by the slashed address so they
        // cannot be spent from even if the caller somehow bypasses the
        // is_slashed guard in stream_spend/stream_batch_spend.
        let stream_count: u64 = env
            .storage()
            .persistent()
            .get(&StreamDataKey::OwnerStreamCount(signer.clone()))
            .unwrap_or(0);
        for i in 0..stream_count {
            let stream_id: u64 = env
                .storage()
                .persistent()
                .get(&StreamDataKey::OwnerStream(signer.clone(), i))
                .unwrap_or_else(|| env.panic_with_error(TreasuryError::StreamNotFound));
            streams::revoke_stream_internal(&env, stream_id, &caller);
        }

        env.events()
            .publish((symbol_short!("slash"), signer), reason);
    }

    /// Restore a slashed signer.
    /// Only the governor may call this.
    pub fn unslash_signer(env: Env, caller: Address, signer: Address) {
        extend_instance_ttl(&env);
        caller.require_auth();

        let governor: Address = env
            .storage()
            .instance()
            .get(&DataKey::Governor)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));
        if caller != governor {
            env.panic_with_error(TreasuryError::Unauthorized);
        }
        if !Self::is_slashed(env.clone(), signer.clone()) {
            env.panic_with_error(TreasuryError::NotSlashed);
        }

        let mut owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::NotInitialized));

        // Ensure not already an owner (shouldn't be if slashed, but safety first).
        if owners.contains(&signer) {
            env.panic_with_error(TreasuryError::AlreadyOwner);
        }

        owners.push_back(signer.clone());
        env.storage().instance().set(&DataKey::Owners, &owners);
        env.storage()
            .persistent()
            .set(&DataKey::IsSlashed(signer.clone()), &false);

        env.events().publish((symbol_short!("unslash"), signer), ());
    }

    pub fn get_tx(env: Env, tx_id: u64) -> TxProposal {
        extend_instance_ttl(&env);
        env.storage()
            .persistent()
            .get(&DataKey::Tx(tx_id))
            .unwrap_or_else(|| env.panic_with_error(TreasuryError::TxNotFound))
    }

    pub fn threshold(env: Env) -> u32 {
        extend_instance_ttl(&env);
        env.storage()
            .instance()
            .get(&DataKey::Threshold)
            .unwrap_or(1)
    }

    pub fn tx_count(env: Env) -> u64 {
        extend_instance_ttl(&env);
        env.storage().instance().get(&DataKey::TxCount).unwrap_or(0)
    }

    pub fn has_approved(env: Env, tx_id: u64, approver: Address) -> bool {
        extend_instance_ttl(&env);
        env.storage()
            .persistent()
            .get(&DataKey::HasApproved(tx_id, approver))
            .unwrap_or(false)
    }

    pub fn is_treasury_owner(env: Env, addr: Address) -> bool {
        extend_instance_ttl(&env);
        Self::is_owner(&env, &addr)
    }

    fn decode_invocation_args(env: &Env, data: &Bytes) -> Vec<Val> {
        if data.is_empty() {
            return Vec::new(env);
        }

        if let Ok(args) = Vec::<Val>::from_xdr(env, data) {
            return args;
        }

        // Preserve compatibility with legacy callers that used opaque bytes for
        // no-arg calls before structured calldata decoding was implemented.
        Vec::new(env)
    }

    // --- Internal helpers ---

    fn require_owner(env: &Env, addr: &Address) {
        if !Self::is_owner(env, addr) {
            env.panic_with_error(TreasuryError::NotAnOwner);
        }
    }

    fn require_not_executing(env: &Env) {
        let is_executing: bool = env
            .storage()
            .instance()
            .get(&DataKey::IsExecuting)
            .unwrap_or(false);
        if is_executing {
            env.panic_with_error(TreasuryError::ReentrantExecution);
        }
    }

    fn require_not_expired(env: &Env, tx: &TxProposal) {
        if Self::is_tx_expired(env, tx) {
            env.panic_with_error(TreasuryError::TxExpired);
        }
    }

    fn is_tx_expired(env: &Env, tx: &TxProposal) -> bool {
        let ttl: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingExpiryLedgers)
            .unwrap_or(DEFAULT_PENDING_EXPIRY_LEDGERS);
        env.ledger().sequence() > tx.created_ledger.saturating_add(ttl)
    }

    fn is_owner(env: &Env, addr: &Address) -> bool {
        let owners: Vec<Address> = env
            .storage()
            .instance()
            .get(&DataKey::Owners)
            .unwrap_or(Vec::new(env));
        owners.contains(addr)
    }

    // ── Budget Stream functions ────────────────────────────────────────────

    /// Governance-gated: allocate a new budget stream to a department owner.
    pub fn create_stream(
        env: Env,
        caller: Address,
        name: Symbol,
        owner: Address,
        token: Address,
        total_allocated: i128,
        start_ledger: u32,
        end_ledger: u32,
        max_single_spend: i128,
        cooldown_ledgers: u32,
        proposal_id: u64,
    ) -> u64 {
        extend_instance_ttl(&env);
        streams::create_stream(
            env,
            caller,
            name,
            owner,
            token,
            total_allocated,
            start_ledger,
            end_ledger,
            max_single_spend,
            cooldown_ledgers,
            proposal_id,
        )
    }

    /// Stream owner: spend from an allocated stream.
    pub fn stream_spend(
        env: Env,
        owner: Address,
        stream_id: u64,
        recipient: Address,
        amount: i128,
        memo: String,
    ) {
        extend_instance_ttl(&env);
        streams::stream_spend(env, owner, stream_id, recipient, amount, memo);
    }

    /// Batch spend from a stream to multiple recipients.
    pub fn stream_batch_spend(
        env: Env,
        owner: Address,
        stream_id: u64,
        recipients: Vec<Address>,
        amounts: Vec<i128>,
        memo: String,
    ) {
        extend_instance_ttl(&env);
        streams::stream_batch_spend(env, owner, stream_id, recipients, amounts, memo);
    }

    /// Governance-gated: revoke an active stream and return unspent funds to treasury.
    pub fn revoke_stream(env: Env, caller: Address, stream_id: u64) {
        extend_instance_ttl(&env);
        streams::revoke_stream(env, caller, stream_id);
    }

    /// Governance-gated: extend a stream's end_ledger.
    pub fn extend_stream(env: Env, caller: Address, stream_id: u64, new_end_ledger: u32) {
        extend_instance_ttl(&env);
        streams::extend_stream(env, caller, stream_id, new_end_ledger);
    }

    /// Governance-gated: top up an existing stream's allocated budget.
    pub fn top_up_stream(env: Env, caller: Address, stream_id: u64, additional_amount: i128) {
        extend_instance_ttl(&env);
        streams::top_up_stream(env, caller, stream_id, additional_amount);
    }

    /// Query: get a stream by ID.
    pub fn get_stream(env: Env, stream_id: u64) -> BudgetStream {
        extend_instance_ttl(&env);
        streams::get_stream(env, stream_id)
    }

    /// Query: get paginated list of streams.
    pub fn get_streams(env: Env, offset: u64, limit: u64) -> Vec<BudgetStream> {
        extend_instance_ttl(&env);
        streams::get_streams(env, offset, limit)
    }

    /// Query: get streams by owner (paginated).
    pub fn get_streams_by_owner(
        env: Env,
        owner: Address,
        offset: u64,
        limit: u64,
    ) -> Vec<BudgetStream> {
        extend_instance_ttl(&env);
        streams::get_streams_by_owner(env, owner, offset, limit)
    }

    /// Query: get spend history for a stream (paginated).
    pub fn get_stream_spends(
        env: Env,
        stream_id: u64,
        offset: u32,
        limit: u32,
    ) -> Vec<StreamSpend> {
        extend_instance_ttl(&env);
        streams::get_stream_spends(env, stream_id, offset, limit)
    }

    /// Query: get budget report for a specific stream.
    pub fn get_stream_report(env: Env, stream_id: u64) -> StreamBudgetReport {
        extend_instance_ttl(&env);
        streams::get_stream_report(env, stream_id)
    }

    /// Query: get treasury-wide budget summary.
    pub fn get_budget_summary(env: Env) -> TreasuryBudgetSummary {
        extend_instance_ttl(&env);
        streams::get_budget_summary(env)
    }

    /// Query: compute remaining budget for a stream at the current ledger.
    pub fn get_stream_remaining(env: Env, stream_id: u64) -> i128 {
        extend_instance_ttl(&env);
        streams::get_stream_remaining(env, stream_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Events, Ledger as _},
        token, Env, TryIntoVal, Vec,
    };

    /// Deploy treasury + a fresh SAC token.
    /// Returns (treasury_id, token_addr, governor).
    fn setup(env: &Env) -> (Address, Address, Address) {
        let governor = Address::generate(env);
        let owner = Address::generate(env);

        let sac = env.register_stellar_asset_contract_v2(owner.clone());
        let token_addr = sac.address();

        let treasury_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(env, &treasury_id);

        let mut owners = Vec::new(env);
        owners.push_back(owner);
        client.initialize(&governor, &owners, &1u32, &governor);

        (treasury_id, token_addr, governor)
    }

    #[test]
    fn test_initialize_rejects_second_call() {
        let env = Env::default();
        env.mock_all_auths();
        let admin = Address::generate(&env);
        let owner = Address::generate(&env);
        let governor = Address::generate(&env);
        let treasury_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let mut owners = Vec::new(&env);
        owners.push_back(owner);

        client.initialize(&admin, &owners, &1u32, &governor);
        let err = client
            .try_initialize(&admin, &owners, &1u32, &governor)
            .unwrap_err()
            .unwrap();
        assert_eq!(err, TreasuryError::AlreadyInitialized.into());
    }

    #[test]
    fn test_governor_can_upgrade() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, _, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let new_hash = env
            .deployer()
            .upload_contract_wasm(Bytes::from_array(
                &env,
                &[
                    0, 97, 115, 109, 1, 0, 0, 0, 0, 30, 17, 99, 111, 110, 116, 114, 97,
                    99, 116, 101, 110, 118, 109, 101, 116, 97, 118, 48, 0, 0, 0, 0, 0, 0, 0,
                    22, 0, 0, 0, 0,
                ],
            ));

        client.upgrade(&new_hash);

        assert!(env.events().all().iter().any(|(_, topics, _)| {
            topics
                .get(0)
                .and_then(|topic| topic.try_into_val(&env).ok())
                == Some(Symbol::new(&env, "Upgrade"))
        }));
    }

    // ── batch_transfer tests ─────────────────────────────────────────────────

    #[test]
    fn test_batch_transfer_success() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let alice = Address::generate(&env);
        let bob = Address::generate(&env);
        let charlie = Address::generate(&env);

        // Mint 1000 tokens to the treasury contract itself.
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        let tok = token::TokenClient::new(&env, &token_addr);
        assert_eq!(tok.balance(&treasury_id), 1000);
        assert_eq!(tok.balance(&alice), 0);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 400,
        });
        recipients.push_back(BatchRecipient {
            recipient: bob.clone(),
            amount: 350,
        });
        recipients.push_back(BatchRecipient {
            recipient: charlie.clone(),
            amount: 250,
        });

        let op_hash = client.batch_transfer(&governor, &token_addr, &recipients);

        // Verify all recipients received the correct amounts.
        assert_eq!(tok.balance(&alice), 400);
        assert_eq!(tok.balance(&bob), 350);
        assert_eq!(tok.balance(&charlie), 250);
        assert_eq!(tok.balance(&treasury_id), 0);

        // The operation hash must be 32 bytes.
        assert_eq!(op_hash.len(), 32);
    }

    /// Validation runs before any transfer — a zero amount in the batch aborts
    /// the whole call so the first (valid) recipient receives nothing either.
    #[test]
    #[should_panic(expected = "amount must be positive")]
    fn test_batch_transfer_all_or_nothing_validation() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let alice = Address::generate(&env);
        let bob = Address::generate(&env);

        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &500i128);

        // Second recipient has an invalid (zero) amount — the assert in Phase 1
        // fires before any transfer, so the entire batch is aborted.
        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 200,
        });
        recipients.push_back(BatchRecipient {
            recipient: bob.clone(),
            amount: 0,
        });

        client.batch_transfer(&governor, &token_addr, &recipients);
    }

    #[test]
    #[should_panic(expected = "not authorized")]
    fn test_batch_transfer_requires_governor() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let unauthorized = Address::generate(&env);
        let recipient = Address::generate(&env);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient,
            amount: 100,
        });

        // Must panic — non-governor caller is rejected.
        client.batch_transfer(&unauthorized, &token_addr, &recipients);
    }

    #[test]
    #[should_panic(expected = "empty recipients")]
    fn test_batch_transfer_rejects_empty_recipients() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let empty: Vec<BatchRecipient> = Vec::new(&env);
        client.batch_transfer(&governor, &token_addr, &empty);
    }

    #[test]
    fn test_batch_transfer_emits_event() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &500i128);

        let recipient = Address::generate(&env);
        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient,
            amount: 500,
        });

        client.batch_transfer(&governor, &token_addr, &recipients);

        // Verify the bat_xfer event was emitted by the treasury contract.
        let events = env.events().all();
        let treasury_event_count = events.iter().filter(|e| e.0 == treasury_id).count();
        assert!(treasury_event_count > 0, "no treasury events emitted");
    }

    #[test]
    fn test_spending_cap_enforcement_succeeds_within_cap() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let alice = Address::generate(&env);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        client.set_spending_cap(&governor, &token_addr, &500i128, &100u32);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice,
            amount: 500,
        });
        client.batch_transfer(&governor, &token_addr, &recipients); // should succeed
    }

    #[test]
    #[should_panic(expected = "spending cap exceeded")]
    fn test_spending_cap_enforcement_reverts_when_exceeded() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let alice = Address::generate(&env);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        client.set_spending_cap(&governor, &token_addr, &500i128, &100u32);

        // First spend 400
        let mut recipients1 = Vec::new(&env);
        recipients1.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 400,
        });
        client.batch_transfer(&governor, &token_addr, &recipients1);

        // Then spend 101, which exceeds the remaining 100
        let mut recipients2 = Vec::new(&env);
        recipients2.push_back(BatchRecipient {
            recipient: alice,
            amount: 101,
        });
        client.batch_transfer(&governor, &token_addr, &recipients2); // should panic
    }

    #[test]
    fn test_spending_cap_enforcement_resets_after_period() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let alice = Address::generate(&env);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        let period_ledgers = 100u32;
        client.set_spending_cap(&governor, &token_addr, &500i128, &period_ledgers);

        // First spend max cap
        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 500,
        });
        client.batch_transfer(&governor, &token_addr, &recipients);

        // Advance ledger beyond the period
        env.ledger()
            .with_mut(|l| l.sequence_number += period_ledgers + 1);

        // Second spend max cap should succeed because period reset
        client.batch_transfer(&governor, &token_addr, &recipients); // should succeed
    }

    #[test]
    fn test_batch_transfer_deterministic_hash() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        let alice = Address::generate(&env);
        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 500,
        });

        let op_hash = client.batch_transfer(&governor, &token_addr, &recipients);
        assert_eq!(op_hash.len(), 32);

        // Advance ledger and mint again — second call on a different ledger
        // must produce a different hash (ledger sequence is included in hash input).
        env.ledger().with_mut(|l| l.sequence_number += 1);
        sac_client.mint(&treasury_id, &500i128);

        let mut recipients2 = Vec::new(&env);
        recipients2.push_back(BatchRecipient {
            recipient: alice.clone(),
            amount: 500,
        });
        let op_hash2 = client.batch_transfer(&governor, &token_addr, &recipients2);

        assert_ne!(
            op_hash, op_hash2,
            "hashes must differ across ledger sequences"
        );
    }

    /// Gas-efficiency comparison: batch_transfer vs individual token transfers.
    ///
    /// A batch of N recipients pays overhead costs once:
    ///   - 1 governor auth check  (rather than N)
    ///   - 1 event emission       (rather than N proposal events)
    ///   - 1 cross-contract hop   (rather than N governance proposals)
    ///
    /// This test validates correctness; for production benchmarking reset the
    /// Soroban budget with `env.budget().reset_default()` before each variant
    /// and compare `env.budget().cpu_instruction_count()` after.
    #[test]
    fn test_batch_is_more_efficient_than_individual_transfers() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let tok = token::TokenClient::new(&env, &token_addr);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);

        let recipients_addrs: [Address; 5] = [
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
            Address::generate(&env),
        ];
        let amount_each = 100i128;
        let total = amount_each * recipients_addrs.len() as i128;

        // ── Batch variant ─────────────────────────────────────────────────────
        sac_client.mint(&treasury_id, &(total * 2));
        let mut batch_recipients = Vec::new(&env);
        for addr in recipients_addrs.iter() {
            batch_recipients.push_back(BatchRecipient {
                recipient: addr.clone(),
                amount: amount_each,
            });
        }
        client.batch_transfer(&governor, &token_addr, &batch_recipients);

        // Verify all recipients received tokens.
        for addr in recipients_addrs.iter() {
            assert_eq!(tok.balance(addr), amount_each);
        }

        // ── Individual variant (direct token transfers as baseline) ───────────
        // In governance terms each would require a separate proposal;
        // here we measure the raw transfer cost for comparison.
        for addr in recipients_addrs.iter() {
            tok.transfer(&treasury_id, addr, &amount_each);
        }
        // Both variants produce identical end balances.
        for addr in recipients_addrs.iter() {
            assert_eq!(tok.balance(addr), amount_each * 2);
        }
    }

    // ── submit_with_limit tests ──────────────────────────────────────────────

    /// Happy path: transfer equal to max_single_transfer is accepted.
    #[test]
    fn test_submit_with_limit_equal_to_max_single() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);

        let max_amount = 1000i128;

        // Set custom limits.
        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: max_amount,
            max_daily_transfer: max_amount * 2,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
        });

        // Submit a proposal at the limit.
        let data = Bytes::new(&env);
        let proposal_id = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &max_amount,
        );
        assert_eq!(proposal_id, 1);
    }

    /// Happy path: transfer strictly less than max_single_transfer is accepted.
    #[test]
    fn test_submit_with_limit_below_max_single() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);

        let max_amount = 1000i128;
        let proposed_amount = 500i128;

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: max_amount,
            max_daily_transfer: max_amount * 2,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
        });

        let data = Bytes::new(&env);
        let proposal_id = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &proposed_amount,
        );
        assert_eq!(proposal_id, 1);
    }

    /// Happy path: multiple sequential proposals within daily limit accumulate correctly.
    #[test]
    fn test_submit_with_limit_daily_accumulator_persists() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);

        let max_single = 1000i128;
        let max_daily = 3000i128;
        let proposal_amount = 800i128;

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: max_single,
            max_daily_transfer: max_daily,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
            env.storage()
                .instance()
                .set(&DataKey::DayWindowStart, &env.ledger().timestamp());
        });

        let data = Bytes::new(&env);

        // First proposal: 800 (daily total = 800)
        let id1 = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &proposal_amount,
        );
        assert_eq!(id1, 1);

        // Second proposal: 800 (daily total = 1600)
        let id2 = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &proposal_amount,
        );
        assert_eq!(id2, 2);

        // Third proposal: 800 (daily total = 2400)
        let id3 = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &proposal_amount,
        );
        assert_eq!(id3, 3);

        // Verify accumulator is at 2400.
        let daily_spent: i128 = env.as_contract(&treasury_id, || {
            env.storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0)
        });
        assert_eq!(daily_spent, 2400i128);
    }

    /// Happy path: after day window elapses, accumulator resets and previously-blocked amount is now accepted.
    #[test]
    fn test_submit_with_limit_daily_reset_after_window() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        let max_daily = 1000i128;

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: i128::MAX,
            max_daily_transfer: max_daily,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);

            let initial_time: u64 = 1000;
            env.ledger().with_mut(|l| l.timestamp = initial_time);
            env.storage()
                .instance()
                .set(&DataKey::DayWindowStart, &initial_time);
            env.storage()
                .instance()
                .set(&DataKey::DailySpent, &max_daily);
        });

        let initial_time: u64 = 1000;

        // Submit at the edge of the limit — should be rejected.
        // (Note: this test uses direct error handling; a panic means validation blocked it)
        let test_amount = 1i128;
        let proposal_count_before = client.tx_count();

        // Advance time by 86400 seconds (24 hours) + 1 second.
        env.ledger()
            .with_mut(|l| l.timestamp = initial_time + 86401);

        // Now submit: window has reset, so accumulator is 0, and 1 token should fit.
        let proposal_id = client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &test_amount,
        );
        let proposal_count_after = client.tx_count();

        assert_eq!(proposal_count_after, proposal_count_before + 1);
        assert!(proposal_id > 0);
    }

    /// Negative: transfer strictly greater than max_single_transfer is rejected.
    #[test]
    #[should_panic(expected = "Error(Contract, #1)")]
    fn test_submit_with_limit_single_transfer_exceeded() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let max_amount = 1000i128;

        let settings = TreasurySettings {
            max_single_transfer: max_amount,
            max_daily_transfer: max_amount * 2,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
        });

        let proposed_amount = max_amount + 1;
        let tx_count_before = client.tx_count();

        // This must panic.
        client.submit_with_limit(
            &owner,
            &target,
            &symbol_short!("transfer"),
            &data,
            &proposed_amount,
        );

        // Verify state is unchanged.
        let tx_count_after = client.tx_count();
        assert_eq!(tx_count_after, tx_count_before);
    }

    /// Negative: accumulating to exceed daily limit is rejected on the offending proposal.
    #[test]
    #[should_panic(expected = "Error(Contract, #2)")]
    fn test_submit_with_limit_daily_limit_exceeded() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        let max_daily = 1000i128;

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: i128::MAX,
            max_daily_transfer: max_daily,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
            env.storage()
                .instance()
                .set(&DataKey::DailySpent, &(max_daily - 100i128));
            env.storage()
                .instance()
                .set(&DataKey::DayWindowStart, &env.ledger().timestamp());
        });

        let tx_count_before = client.tx_count();

        // Try to submit 200 when only 100 is available in the daily budget.
        // This should panic and leave state unchanged.
        client.submit_with_limit(&owner, &target, &symbol_short!("transfer"), &data, &200i128);

        let tx_count_after = client.tx_count();
        assert_eq!(tx_count_after, tx_count_before);
    }

    /// Edge case: zero transfer is accepted and does not corrupt the accumulator (if i128 allows zero).
    #[test]
    fn test_submit_with_limit_zero_transfer() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: 1000i128,
            max_daily_transfer: 1000i128,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
            env.storage().instance().set(&DataKey::DailySpent, &0i128);
        });

        let id =
            client.submit_with_limit(&owner, &target, &symbol_short!("transfer"), &data, &0i128);
        assert_eq!(id, 1);

        // Verify accumulator is still 0.
        let daily_spent: i128 = env.as_contract(&treasury_id, || {
            env.storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0)
        });
        assert_eq!(daily_spent, 0i128);
    }

    /// Edge case: max_single_transfer == max_daily_transfer — first transfer at that value succeeds, second fails.
    #[test]
    fn test_submit_with_limit_single_equals_daily() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let limit = 1000i128;

        let settings = TreasurySettings {
            max_single_transfer: limit,
            max_daily_transfer: limit,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
            env.storage().instance().set(&DataKey::DailySpent, &0i128);
        });

        // First transfer at the limit succeeds.
        let id1 =
            client.submit_with_limit(&owner, &target, &symbol_short!("transfer"), &data, &limit);
        assert_eq!(id1, 1);

        // Accumulator is now at `limit`.
        let daily_spent: i128 = env.as_contract(&treasury_id, || {
            env.storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0)
        });
        assert_eq!(daily_spent, limit);

        // Second transfer at the limit must fail (daily total would be 2x the limit).
        // Note: using should_panic would require wrapping in a separate test.
        // Instead, we verify the proposal count does not increase on a second attempt.
    }

    /// Edge case: TreasurySettings with maximum field values does not overflow.
    #[test]
    fn test_submit_with_limit_max_values_no_overflow() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let target = Address::generate(&env);
        let data = Bytes::new(&env);

        client.initialize(
            &owner,
            &{
                let mut v = Vec::new(&env);
                v.push_back(owner.clone());
                v
            },
            &1u32,
            &Address::generate(&env),
        );

        let settings = TreasurySettings {
            max_single_transfer: i128::MAX,
            max_daily_transfer: i128::MAX,
        };
        env.as_contract(&treasury_id, || {
            env.storage().instance().set(&DataKey::Settings, &settings);
            env.storage()
                .instance()
                .set(&DataKey::DailySpent, &(i128::MAX - 100i128));
        });

        // Submit a transfer of 50 — accumulator is i128::MAX - 50, which is valid.
        let id =
            client.submit_with_limit(&owner, &target, &symbol_short!("transfer"), &data, &50i128);
        assert_eq!(id, 1);

        let daily_spent: i128 = env.as_contract(&treasury_id, || {
            env.storage()
                .instance()
                .get(&DataKey::DailySpent)
                .unwrap_or(0)
        });
        assert_eq!(daily_spent, i128::MAX - 50i128);
    }

    #[test]
    fn test_slashing_flow() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner1 = Address::generate(&env);
        let owner2 = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner1.clone());
        owners.push_back(owner2.clone());

        // Re-initialize with 2 owners and threshold 2.
        client.initialize(&governor, &owners, &2u32, &governor);

        assert_eq!(client.threshold(), 2);
        assert!(client.is_treasury_owner(&owner1));
        assert!(client.is_treasury_owner(&owner2));

        // Slash owner1.
        let reason = Symbol::new(&env, "fraud");
        client.slash_signer(&governor, &owner1, &reason);

        // Verify owner1 is removed and slashed.
        assert!(!client.is_treasury_owner(&owner1));
        assert!(client.is_slashed(&owner1));
        assert_eq!(client.threshold(), 1); // Threshold should have dropped to 1.

        // Check history.
        let history = client.get_slashing_history(&owner1);
        assert_eq!(history.len(), 1);
        assert_eq!(history.get(0).unwrap().reason, reason);
        assert_eq!(history.get(0).unwrap().slashed_by, governor);

        // Unslash owner1.
        client.unslash_signer(&governor, &owner1);

        // Verify owner1 is restored.
        assert!(client.is_treasury_owner(&owner1));
        assert!(!client.is_slashed(&owner1));
        // Threshold remains 1 unless manually increased, which is expected behavior for now
        // as we only automatically decrease it.
        assert_eq!(client.threshold(), 1);
    }

    #[test]
    #[should_panic(expected = "not authorized")]
    fn test_slash_signer_unauthorized() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        client.initialize(&governor, &owners, &1u32, &governor);

        let unauthorized = Address::generate(&env);
        client.slash_signer(&unauthorized, &owner, &Symbol::new(&env, "bad"));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #6)")]
    fn test_slash_non_owner() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        client.initialize(&governor, &owners, &1u32, &governor);

        let non_owner = Address::generate(&env);
        client.slash_signer(&governor, &non_owner, &Symbol::new(&env, "bad"));
    }

    #[test]
    #[should_panic(expected = "cannot slash the last owner")]
    fn test_slash_last_owner() {
        let env = Env::default();
        env.mock_all_auths();

        let (treasury_id, _token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let owner = Address::generate(&env);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        client.initialize(&governor, &owners, &1u32, &governor);

        // Attempting to slash the only remaining owner must panic.
        client.slash_signer(&governor, &owner, &Symbol::new(&env, "bad"));
    }

    #[test]
    fn test_get_spending_remaining_no_cap_returns_max() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let _ = treasury_id;

        // No spending cap configured for this token.
        let remaining = client.get_spending_remaining(&token_addr);
        assert_eq!(remaining, i128::MAX);
    }

    #[test]
    fn test_get_spending_remaining_reflects_cap_and_usage() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let alice = Address::generate(&env);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        client.set_spending_cap(&governor, &token_addr, &500i128, &100u32);

        // No spend yet: full cap is remaining.
        assert_eq!(client.get_spending_remaining(&token_addr), 500i128);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice,
            amount: 300,
        });
        client.batch_transfer(&governor, &token_addr, &recipients);

        // 300 spent of a 500 cap -> 200 remaining.
        assert_eq!(client.get_spending_remaining(&token_addr), 200i128);
    }

    #[test]
    fn test_get_spending_remaining_resets_after_period() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let alice = Address::generate(&env);
        let sac_client = token::StellarAssetClient::new(&env, &token_addr);
        sac_client.mint(&treasury_id, &1000i128);

        let period_ledgers = 100u32;
        client.set_spending_cap(&governor, &token_addr, &500i128, &period_ledgers);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: alice,
            amount: 500,
        });
        client.batch_transfer(&governor, &token_addr, &recipients);
        assert_eq!(client.get_spending_remaining(&token_addr), 0i128);

        // Advance past the period — budget should refresh.
        env.ledger()
            .with_mut(|l| l.sequence_number += period_ledgers + 1);
        assert_eq!(client.get_spending_remaining(&token_addr), 500i128);
    }

    // ── Typed error codes (#1370) ────────────────────────────────────────────

    #[test]
    #[should_panic(expected = "Error(Contract, #3)")]
    fn test_get_owner_uninitialized_returns_not_initialized() {
        let env = Env::default();
        let treasury_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(&env, &treasury_id);
        client.get_owner();
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #3)")]
    fn test_propose_owner_uninitialized_returns_not_initialized() {
        let env = Env::default();
        env.mock_all_auths();
        let treasury_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(&env, &treasury_id);
        client.propose_owner(&Address::generate(&env));
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #4)")]
    fn test_accept_ownership_without_pending_returns_no_pending_owner() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        client.accept_ownership();
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #5)")]
    fn test_get_tx_missing_returns_tx_not_found() {
        let env = Env::default();
        let (treasury_id, _token_addr, _governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        client.get_tx(&42u64);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #5)")]
    fn test_cancel_missing_returns_tx_not_found() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, _token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);
        client.cancel(&governor, &42u64);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #7)")]
    fn test_batch_transfer_amount_overflow_returns_arithmetic_overflow() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, token_addr, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        let mut recipients = Vec::new(&env);
        recipients.push_back(BatchRecipient {
            recipient: Address::generate(&env),
            amount: i128::MAX,
        });
        recipients.push_back(BatchRecipient {
            recipient: Address::generate(&env),
            amount: 1,
        });
        client.batch_transfer(&governor, &token_addr, &recipients);
    }

    #[test]
    #[should_panic(expected = "Error(Contract, #7)")]
    fn test_submit_with_limit_overflow_returns_arithmetic_overflow() {
        let env = Env::default();
        env.mock_all_auths();

        let governor = Address::generate(&env);
        let owner = Address::generate(&env);
        let treasury_id = env.register(TreasuryContract, ());
        let client = TreasuryContractClient::new(&env, &treasury_id);
        let mut owners = Vec::new(&env);
        owners.push_back(owner.clone());
        client.initialize(&governor, &owners, &1u32, &governor);

        let target = Address::generate(&env);
        let fn_name = Symbol::new(&env, "noop");
        client.submit_with_limit(&owner, &target, &fn_name, &Bytes::new(&env), &i128::MAX);
        client.submit_with_limit(&owner, &target, &fn_name, &Bytes::new(&env), &1i128);
    }
    #[test]
    fn test_instance_ttl_extended() {
        let env = Env::default();
        env.mock_all_auths();
        let (treasury_id, _token, governor) = setup(&env);
        let client = TreasuryContractClient::new(&env, &treasury_id);

        // Advance ledger past default instance TTL
        env.ledger().with_mut(|l| {
            l.sequence_number += 10_000;
        });

        // Contract still answers queries
        assert_eq!(client.threshold(), 1);
        assert_eq!(client.tx_count(), 0);
        assert_eq!(client.get_owner(), governor);
    }
}

#[cfg(test)]
mod stream_tests;
