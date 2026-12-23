-- Subscription Calendar schema: subscriptions, subscription_overrides,
-- user default reminder lead time, and guest sync subscription tracking.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS default_reminder_days INTEGER NOT NULL DEFAULT 3;

UPDATE users
   SET default_reminder_days = 3
 WHERE default_reminder_days IS NULL
    OR default_reminder_days < 0
    OR default_reminder_days > 60;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_users_default_reminder_days'
       AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_default_reminder_days
      CHECK (default_reminder_days BETWEEN 0 AND 60);
  END IF;
END $$;

ALTER TABLE guest_sync_batches
  ADD COLUMN IF NOT EXISTS subscriptions_imported INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_guest_sync_batches_subscriptions_imported'
       AND conrelid = 'guest_sync_batches'::regclass
  ) THEN
    ALTER TABLE guest_sync_batches
      ADD CONSTRAINT chk_guest_sync_batches_subscriptions_imported
      CHECK (subscriptions_imported >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'family')),
  owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('recurring', 'one_off')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  currency_code TEXT NOT NULL DEFAULT 'EUR' CHECK (currency_code ~ '^[A-Z]{3}$'),
  custom_fx_rate DOUBLE PRECISION CHECK (
    custom_fx_rate IS NULL OR (custom_fx_rate > 0 AND custom_fx_rate <= 1000000)
  ),
  frequency TEXT CHECK (
    frequency IS NULL OR frequency IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly', 'custom')
  ),
  custom_interval INTEGER CHECK (
    custom_interval IS NULL OR custom_interval BETWEEN 1 AND 365
  ),
  custom_unit TEXT CHECK (
    custom_unit IS NULL OR custom_unit IN ('days', 'weeks', 'months')
  ),
  start_date TEXT NOT NULL CHECK (start_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  end_date TEXT NOT NULL CHECK (end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND end_date >= start_date),
  website_domain TEXT NOT NULL DEFAULT '' CHECK (char_length(website_domain) <= 120),
  reminder_days_before INTEGER CHECK (
    reminder_days_before IS NULL OR reminder_days_before BETWEEN 0 AND 60
  ),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 280),
  status_changed_at TEXT CHECK (
    status_changed_at IS NULL OR status_changed_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (scope = 'personal' AND family_id IS NULL) OR
    (scope = 'family' AND family_id IS NOT NULL)
  ),
  CHECK (
    (kind = 'one_off' AND frequency IS NULL AND custom_interval IS NULL AND custom_unit IS NULL AND end_date = start_date) OR
    (kind = 'recurring' AND frequency IS NOT NULL)
  ),
  CHECK (
    (frequency = 'custom' AND custom_interval IS NOT NULL AND custom_unit IS NOT NULL) OR
    (frequency IS DISTINCT FROM 'custom' AND custom_interval IS NULL AND custom_unit IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_owner_scope ON subscriptions(owner_id, scope);
CREATE INDEX IF NOT EXISTS idx_subscriptions_family_scope ON subscriptions(family_id, scope);

CREATE TABLE IF NOT EXISTS subscription_overrides (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  original_date TEXT NOT NULL CHECK (original_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  action TEXT NOT NULL CHECK (action IN ('skip', 'modify')),
  override_date TEXT CHECK (override_date IS NULL OR override_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  override_amount_cents BIGINT CHECK (
    override_amount_cents IS NULL OR (override_amount_cents > 0 AND override_amount_cents <= 100000000000)
  ),
  override_note TEXT CHECK (override_note IS NULL OR char_length(override_note) <= 280),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (subscription_id, original_date),
  CHECK (
    (action = 'skip' AND override_date IS NULL AND override_amount_cents IS NULL AND override_note IS NULL) OR
    (action = 'modify')
  )
);

CREATE INDEX IF NOT EXISTS idx_subscription_overrides_sub_id ON subscription_overrides(subscription_id);
