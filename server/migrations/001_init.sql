-- Initial relational schema for Patrimoine EUR (shared PostgreSQL database)

CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  family_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY CHECK (char_length(id) BETWEEN 4 AND 64),
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  invite_code TEXT NOT NULL UNIQUE CHECK (invite_code = id),
  created_by TEXT NOT NULL REFERENCES users(uid),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_users_family_id'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT fk_users_family_id
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS family_members (
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (family_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_family_members_user_id ON family_members(user_id);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  category TEXT NOT NULL CHECK (category IN ('bank', 'cash', 'savings')),
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'family')),
  owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE CASCADE,
  balance_cents BIGINT NOT NULL DEFAULT 0 CHECK (balance_cents BETWEEN -100000000000 AND 100000000000),
  visible_to_family BOOLEAN NOT NULL DEFAULT FALSE,
  shared_family_id TEXT REFERENCES families(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (scope = 'personal' AND family_id IS NULL) OR
    (scope = 'family' AND family_id IS NOT NULL)
  ),
  CHECK (
    (visible_to_family = FALSE AND shared_family_id IS NULL) OR
    (visible_to_family = TRUE AND scope = 'personal' AND shared_family_id IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_accounts_owner_scope ON accounts(owner_id, scope);
CREATE INDEX IF NOT EXISTS idx_accounts_family_scope ON accounts(family_id, scope);
CREATE INDEX IF NOT EXISTS idx_accounts_shared_family ON accounts(shared_family_id) WHERE visible_to_family = TRUE;

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'family')),
  owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('deposit', 'withdrawal', 'transfer_in', 'transfer_out')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  entry_date TEXT NOT NULL CHECK (entry_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 280),
  is_transfer BOOLEAN NOT NULL DEFAULT FALSE,
  transfer_group_id TEXT,
  counterparty_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  counterparty_account_name TEXT NOT NULL DEFAULT '' CHECK (char_length(counterparty_account_name) <= 80),
  created_by_uid TEXT NOT NULL REFERENCES users(uid),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (scope = 'personal' AND family_id IS NULL) OR
    (scope = 'family' AND family_id IS NOT NULL)
  ),
  CHECK (
    (is_transfer = TRUE AND type IN ('transfer_in', 'transfer_out') AND transfer_group_id IS NOT NULL) OR
    (is_transfer = FALSE AND type IN ('deposit', 'withdrawal') AND transfer_group_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_entries_account_id ON entries(account_id);
CREATE INDEX IF NOT EXISTS idx_entries_owner_scope ON entries(owner_id, scope);
CREATE INDEX IF NOT EXISTS idx_entries_family_scope ON entries(family_id, scope);
CREATE INDEX IF NOT EXISTS idx_entries_transfer_group ON entries(transfer_group_id) WHERE transfer_group_id IS NOT NULL;
