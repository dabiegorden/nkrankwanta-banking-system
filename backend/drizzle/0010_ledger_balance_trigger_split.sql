-- Fix for 0009: PL/pgSQL resolves every NEW.<column> reference against the
-- firing table, so the shared balance check failed for ledger_journal rows.
-- One checking function takes the journal id; each table has its own trigger function.
CREATE OR REPLACE FUNCTION "ledger_journal_assert_balanced"(jid uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE debits bigint; credits bigint; lines int;
BEGIN
  SELECT count(*), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'debit'), 0), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'credit'), 0)
    INTO lines, debits, credits FROM "ledger_posting" WHERE journal_id = jid;
  IF lines < 2 OR debits <> credits THEN
    RAISE EXCEPTION 'ledger journal % is not balanced', jid;
  END IF;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "ledger_journal_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "ledger_journal_assert_balanced"(NEW.id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "ledger_posting_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "ledger_journal_assert_balanced"(NEW.journal_id);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DROP TRIGGER "ledger_posting_balanced" ON "ledger_posting";
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "ledger_posting_balanced" AFTER INSERT ON "ledger_posting" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_posting_balanced"();
