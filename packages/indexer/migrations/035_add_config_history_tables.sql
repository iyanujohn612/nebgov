-- Up Migration

-- Add contract column to config_updates to distinguish between governor and conviction voting configs
ALTER TABLE config_updates
  ADD COLUMN IF NOT EXISTS contract VARCHAR(56);

CREATE INDEX IF NOT EXISTS idx_config_updates_contract
  ON config_updates(contract, ledger DESC);

-- Table for governor PauserChanged events
CREATE TABLE IF NOT EXISTS pauser_changes (
    id SERIAL PRIMARY KEY,
    old_pauser VARCHAR(56),
    new_pauser VARCHAR(56),
    ledger INTEGER NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pauser_changes_ledger ON pauser_changes(ledger DESC);
CREATE INDEX IF NOT EXISTS idx_pauser_changes_new_pauser ON pauser_changes(new_pauser);

-- Table for conviction voting config changes (AdminChanged, ConfigUpdated events)
CREATE TABLE IF NOT EXISTS conviction_config_history (
    id SERIAL PRIMARY KEY,
    contract_address VARCHAR(56) NOT NULL,
    event_type VARCHAR(30) NOT NULL,
    old_admin VARCHAR(56),
    new_admin VARCHAR(56),
    config_data JSONB,
    ledger INTEGER NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conviction_config_history_contract ON conviction_config_history(contract_address);
CREATE INDEX IF NOT EXISTS idx_conviction_config_history_ledger ON conviction_config_history(ledger DESC);
CREATE INDEX IF NOT EXISTS idx_conviction_config_history_event_type ON conviction_config_history(event_type);

-- Down Migration

DROP INDEX IF EXISTS idx_conviction_config_history_event_type;
DROP INDEX IF EXISTS idx_conviction_config_history_ledger;
DROP INDEX IF EXISTS idx_conviction_config_history_contract;
DROP TABLE IF EXISTS conviction_config_history;

DROP INDEX IF EXISTS idx_pauser_changes_new_pauser;
DROP INDEX IF EXISTS idx_pauser_changes_ledger;
DROP TABLE IF EXISTS pauser_changes;

DROP INDEX IF EXISTS idx_config_updates_contract;
ALTER TABLE config_updates
  DROP COLUMN IF EXISTS contract;
