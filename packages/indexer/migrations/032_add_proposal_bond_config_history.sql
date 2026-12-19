-- Up Migration

CREATE TABLE IF NOT EXISTS proposal_bond_config_history (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(56) NOT NULL,
    bond_amount NUMERIC(38,0) NOT NULL,
    updated_ledger INTEGER NOT NULL,
    transaction_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bond_config_history_contract ON proposal_bond_config_history(contract_address);
CREATE INDEX IF NOT EXISTS idx_bond_config_history_ledger ON proposal_bond_config_history(updated_ledger);

-- Down Migration

DROP TABLE IF EXISTS proposal_bond_config_history;
