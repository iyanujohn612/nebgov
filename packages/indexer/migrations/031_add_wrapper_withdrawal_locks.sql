-- Up Migration

CREATE TABLE IF NOT EXISTS wrapper_withdrawal_locks (
    id SERIAL PRIMARY KEY,
    account VARCHAR(56) NOT NULL,
    end_ledger INTEGER NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wrapper_locks_account ON wrapper_withdrawal_locks(account);

-- Down Migration

DROP TABLE IF EXISTS wrapper_withdrawal_locks;
