-- Idempotency tracking for guest localStorage-to-account data migration

CREATE TABLE IF NOT EXISTS guest_sync_batches (
  user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  sync_id TEXT NOT NULL CHECK (char_length(sync_id) BETWEEN 8 AND 128),
  accounts_imported INTEGER NOT NULL CHECK (accounts_imported >= 0),
  entries_imported INTEGER NOT NULL CHECK (entries_imported >= 0),
  account_id_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, sync_id)
);

CREATE INDEX IF NOT EXISTS idx_guest_sync_batches_created_at
  ON guest_sync_batches(created_at);
