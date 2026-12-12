-- Per-user display currency symbol preference (display-only, default '€')

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS currency_symbol TEXT NOT NULL DEFAULT '€';

UPDATE users
   SET currency_symbol = '€'
 WHERE currency_symbol IS NULL
    OR char_length(currency_symbol) NOT BETWEEN 1 AND 5
    OR btrim(currency_symbol) <> currency_symbol
    OR currency_symbol ~ '[[:space:][:cntrl:]0-9+<>"''`-]'
    OR strpos(currency_symbol, '\') > 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_users_currency_symbol'
       AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_currency_symbol
      CHECK (
        char_length(currency_symbol) BETWEEN 1 AND 5
        AND btrim(currency_symbol) = currency_symbol
        AND currency_symbol !~ '[[:space:][:cntrl:]0-9+<>"''`-]'
        AND strpos(currency_symbol, '\') = 0
      );
  END IF;
END $$;
