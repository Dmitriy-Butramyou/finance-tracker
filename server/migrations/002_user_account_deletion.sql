-- Support safe user account deletion and case-insensitive email uniqueness

-- 1. Enforce case-insensitive email uniqueness at the database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

-- 2. Allow families.created_by to be NULL with ON DELETE SET NULL
ALTER TABLE families ALTER COLUMN created_by DROP NOT NULL;

DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE c.conrelid = 'families'::regclass
       AND c.contype = 'f'
       AND a.attname = 'created_by'
  LOOP
    EXECUTE format('ALTER TABLE families DROP CONSTRAINT %I', con_name);
  END LOOP;

  ALTER TABLE families
    ADD CONSTRAINT fk_families_created_by
    FOREIGN KEY (created_by) REFERENCES users(uid) ON DELETE SET NULL;
END $$;

-- 3. Allow entries.created_by_uid to be NULL with ON DELETE SET NULL
ALTER TABLE entries ALTER COLUMN created_by_uid DROP NOT NULL;

DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE c.conrelid = 'entries'::regclass
       AND c.contype = 'f'
       AND a.attname = 'created_by_uid'
  LOOP
    EXECUTE format('ALTER TABLE entries DROP CONSTRAINT %I', con_name);
  END LOOP;

  ALTER TABLE entries
    ADD CONSTRAINT fk_entries_created_by_uid
    FOREIGN KEY (created_by_uid) REFERENCES users(uid) ON DELETE SET NULL;
END $$;
