-- Up Migration

CREATE TABLE IF NOT EXISTS treasury_transactions (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(56) NOT NULL,
    action_id NUMERIC(38,0) NOT NULL,
    proposer VARCHAR(56) NOT NULL,
    target_address VARCHAR(56) NOT NULL,
    function_name TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'pending',
    created_ledger INTEGER NOT NULL,
    executed_ledger INTEGER,
    cancelled_ledger INTEGER,
    approval_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(contract_address, action_id)
);

CREATE TABLE IF NOT EXISTS treasury_transaction_approvals (
    id SERIAL PRIMARY KEY,
    transaction_id INTEGER NOT NULL REFERENCES treasury_transactions(id) ON DELETE CASCADE,
    approver VARCHAR(56) NOT NULL,
    approved BOOLEAN NOT NULL DEFAULT TRUE,
    approved_ledger INTEGER,
    revoked_ledger INTEGER,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS treasury_signer_slashes (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(56) NOT NULL,
    signer_address VARCHAR(56) NOT NULL,
    slashed_ledger INTEGER NOT NULL,
    transaction_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_treasury_trans_contract ON treasury_transactions(contract_address);
CREATE INDEX IF NOT EXISTS idx_treasury_trans_status ON treasury_transactions(status);
CREATE INDEX IF NOT EXISTS idx_treasury_trans_proposer ON treasury_transactions(proposer);
CREATE INDEX IF NOT EXISTS idx_treasury_trans_approvals_trans ON treasury_transaction_approvals(transaction_id);
CREATE INDEX IF NOT EXISTS idx_treasury_trans_approvals_approver ON treasury_transaction_approvals(approver);
CREATE INDEX IF NOT EXISTS idx_treasury_slash_contract ON treasury_signer_slashes(contract_address);
CREATE INDEX IF NOT EXISTS idx_treasury_slash_signer ON treasury_signer_slashes(signer_address);

-- Down Migration

DROP TABLE IF EXISTS treasury_transaction_approvals;
DROP TABLE IF EXISTS treasury_transactions;
DROP TABLE IF EXISTS treasury_signer_slashes;
