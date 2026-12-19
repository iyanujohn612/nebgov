-- Up Migration

CREATE TABLE IF NOT EXISTS token_votes_admin_events (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(56) NOT NULL,
    event_type VARCHAR(32) NOT NULL,
    description TEXT,
    affected_address VARCHAR(56),
    affected_token VARCHAR(56),
    old_value TEXT,
    new_value TEXT,
    event_ledger INTEGER NOT NULL,
    transaction_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_token_votes_admin_contract ON token_votes_admin_events(contract_address);
CREATE INDEX IF NOT EXISTS idx_token_votes_admin_type ON token_votes_admin_events(event_type);
CREATE INDEX IF NOT EXISTS idx_token_votes_admin_address ON token_votes_admin_events(affected_address);

-- Down Migration

DROP TABLE IF EXISTS token_votes_admin_events;
