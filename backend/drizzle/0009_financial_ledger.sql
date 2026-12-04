CREATE SEQUENCE "public"."ledger_journal_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."financial_receipt_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "banking_notification_intent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_key" text NOT NULL,
	"transaction_id" uuid NOT NULL,
	"recipient" text NOT NULL,
	"template" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"email_status" text,
	"sms_status" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "banking_notification_recipient_check" CHECK ("banking_notification_intent"."recipient" in ('customer', 'collector')),
	CONSTRAINT "banking_notification_status_check" CHECK ("banking_notification_intent"."status" in ('pending', 'processing', 'delivered', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "financial_receipt" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('RCP-' || lpad(nextval('financial_receipt_reference_seq')::text, 8, '0')) NOT NULL,
	"transaction_id" uuid NOT NULL,
	"journal_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"currency" text DEFAULT 'GHS' NOT NULL,
	"approved_by" text NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "financial_receipt_amount_check" CHECK ("financial_receipt"."amount_pesewas" > 0),
	CONSTRAINT "financial_receipt_currency_check" CHECK ("financial_receipt"."currency" = 'GHS')
);
--> statement-breakpoint
CREATE TABLE "ledger_journal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('JNL-' || lpad(nextval('ledger_journal_reference_seq')::text, 8, '0')) NOT NULL,
	"transaction_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"approved_by" text NOT NULL,
	"correlation_id" text NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_journal_kind_check" CHECK ("ledger_journal"."kind" in ('collection', 'reversal'))
);
--> statement-breakpoint
CREATE TABLE "ledger_posting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"journal_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"ledger_account" text NOT NULL,
	"bank_account_id" uuid,
	"direction" text NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"currency" text DEFAULT 'GHS' NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ledger_posting_account_check" CHECK ("ledger_posting"."ledger_account" in ('customer_deposits', 'field_cash_clearing')),
	CONSTRAINT "ledger_posting_bank_account_check" CHECK (("ledger_posting"."ledger_account" = 'customer_deposits') = ("ledger_posting"."bank_account_id" is not null)),
	CONSTRAINT "ledger_posting_direction_check" CHECK ("ledger_posting"."direction" in ('debit', 'credit')),
	CONSTRAINT "ledger_posting_amount_check" CHECK ("ledger_posting"."amount_pesewas" > 0),
	CONSTRAINT "ledger_posting_currency_check" CHECK ("ledger_posting"."currency" = 'GHS')
);
--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "assigned_reviewer_id" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "assigned_reviewer_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "assigned_reviewer_by" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "correction_requested" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "correction_instructions" text;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "corrects_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "reverses_transaction_id" uuid;--> statement-breakpoint
ALTER TABLE "banking_notification_intent" ADD CONSTRAINT "banking_notification_intent_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_receipt" ADD CONSTRAINT "financial_receipt_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_receipt" ADD CONSTRAINT "financial_receipt_journal_id_ledger_journal_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journal"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_receipt" ADD CONSTRAINT "financial_receipt_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_receipt" ADD CONSTRAINT "financial_receipt_account_id_bank_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "financial_receipt" ADD CONSTRAINT "financial_receipt_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal" ADD CONSTRAINT "ledger_journal_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_journal" ADD CONSTRAINT "ledger_journal_approved_by_user_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_posting" ADD CONSTRAINT "ledger_posting_journal_id_ledger_journal_id_fk" FOREIGN KEY ("journal_id") REFERENCES "public"."ledger_journal"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_posting" ADD CONSTRAINT "ledger_posting_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_posting" ADD CONSTRAINT "ledger_posting_bank_account_id_bank_account_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "banking_notification_event_uq" ON "banking_notification_intent" USING btree ("event_key");--> statement-breakpoint
CREATE INDEX "banking_notification_status_idx" ON "banking_notification_intent" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_receipt_reference_uq" ON "financial_receipt" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "financial_receipt_transaction_uq" ON "financial_receipt" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "financial_receipt_customer_idx" ON "financial_receipt" USING btree ("customer_id","issued_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_reference_uq" ON "ledger_journal" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_journal_transaction_uq" ON "ledger_journal" USING btree ("transaction_id");--> statement-breakpoint
CREATE INDEX "ledger_journal_posted_idx" ON "ledger_journal" USING btree ("posted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_posting_line_uq" ON "ledger_posting" USING btree ("journal_id","ledger_account","direction");--> statement-breakpoint
CREATE INDEX "ledger_posting_account_idx" ON "ledger_posting" USING btree ("bank_account_id","posted_at","id");--> statement-breakpoint
CREATE INDEX "ledger_posting_transaction_idx" ON "ledger_posting" USING btree ("transaction_id");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_assigned_reviewer_id_user_id_fk" FOREIGN KEY ("assigned_reviewer_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_assigned_reviewer_by_user_id_fk" FOREIGN KEY ("assigned_reviewer_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_corrects_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("corrects_transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_reverses_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("reverses_transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_corrects_uq" ON "bank_transaction" USING btree ("corrects_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_reverses_open_uq" ON "bank_transaction" USING btree ("reverses_transaction_id") WHERE "bank_transaction"."status" in ('pending_verification', 'approved');--> statement-breakpoint
CREATE INDEX "bank_transaction_reviewer_idx" ON "bank_transaction" USING btree ("assigned_reviewer_id","status");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_reviewer_check" CHECK ("bank_transaction"."assigned_reviewer_id" is null or "bank_transaction"."assigned_reviewer_id" <> "bank_transaction"."initiated_by");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_reversal_link_check" CHECK (("bank_transaction"."type" = 'reversal') = ("bank_transaction"."reverses_transaction_id" is not null));--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_correction_check" CHECK (not "bank_transaction"."correction_requested" or "bank_transaction"."status" = 'rejected');--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Phase 9C financial guards (hand-written; the statements above are generated).
-- ---------------------------------------------------------------------------
-- Transaction identity, links and decisions are immutable; status follows
-- pending -> approved | rejected, approved -> reversed (only once an approved
-- compensating reversal exists). Review assignment changes only while pending.
CREATE OR REPLACE FUNCTION "bank_transaction_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.customer_id <> OLD.customer_id OR NEW.account_id <> OLD.account_id
     OR NEW.type <> OLD.type OR NEW.direction <> OLD.direction OR NEW.amount_pesewas <> OLD.amount_pesewas
     OR NEW.currency <> OLD.currency OR NEW.channel <> OLD.channel
     OR NEW.collection_method IS DISTINCT FROM OLD.collection_method
     OR NEW.collected_at IS DISTINCT FROM OLD.collected_at OR NEW.submitted_at <> OLD.submitted_at
     OR NEW.initiated_by <> OLD.initiated_by OR NEW.collector_id IS DISTINCT FROM OLD.collector_id
     OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id OR NEW.visit_id IS DISTINCT FROM OLD.visit_id
     OR NEW.client_submission_id IS DISTINCT FROM OLD.client_submission_id
     OR NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint
     OR NEW.notes <> OLD.notes
     OR NEW.corrects_transaction_id IS DISTINCT FROM OLD.corrects_transaction_id
     OR NEW.reverses_transaction_id IS DISTINCT FROM OLD.reverses_transaction_id THEN
    RAISE EXCEPTION 'bank_transaction financial fields are immutable';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'pending_verification' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved' AND NEW.status = 'reversed')) THEN
    RAISE EXCEPTION 'invalid bank_transaction status transition % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status <> 'pending_verification' AND (
       NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
    OR NEW.review_reason IS DISTINCT FROM OLD.review_reason OR NEW.assigned_reviewer_id IS DISTINCT FROM OLD.assigned_reviewer_id
    OR NEW.correction_requested <> OLD.correction_requested
    OR NEW.correction_instructions IS DISTINCT FROM OLD.correction_instructions) THEN
    RAISE EXCEPTION 'a decided bank_transaction review cannot be changed';
  END IF;
  IF NEW.status IN ('approved', 'rejected') AND OLD.status = 'pending_verification'
     AND (NEW.reviewed_by IS NULL OR NEW.reviewed_at IS NULL) THEN
    RAISE EXCEPTION 'a bank_transaction decision requires its independent reviewer';
  END IF;
  IF NEW.status = 'rejected' AND OLD.status = 'pending_verification' AND coalesce(length(trim(NEW.review_reason)), 0) < 10 THEN
    RAISE EXCEPTION 'a rejection requires a reason';
  END IF;
  IF NEW.status = 'reversed' AND NOT EXISTS (
       SELECT 1 FROM "bank_transaction" r WHERE r.reverses_transaction_id = NEW.id AND r.status = 'approved') THEN
    RAISE EXCEPTION 'a transaction is reversed only by an approved reversal';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Financial records are never deleted, pending ones included (closes the
-- Phase 9B pending-deletion gap). Test data lives on a disposable branch.
CREATE OR REPLACE FUNCTION "bank_transaction_no_decided_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'bank_transaction records cannot be deleted';
END;
$$;
--> statement-breakpoint
-- New corrections and reversals must link to an eligible original.
CREATE OR REPLACE FUNCTION "bank_transaction_link_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE o "bank_transaction"%ROWTYPE;
BEGIN
  IF NEW.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'bank_transaction records are created pending verification';
  END IF;
  IF NEW.corrects_transaction_id IS NOT NULL THEN
    SELECT * INTO o FROM "bank_transaction" WHERE id = NEW.corrects_transaction_id FOR UPDATE;
    IF o.status <> 'rejected' OR NOT o.correction_requested OR o.collector_id IS DISTINCT FROM NEW.collector_id
       OR o.customer_id <> NEW.customer_id OR o.type = 'reversal' THEN
      RAISE EXCEPTION 'corrections require a rejected original with a correction request';
    END IF;
  END IF;
  IF NEW.reverses_transaction_id IS NOT NULL THEN
    SELECT * INTO o FROM "bank_transaction" WHERE id = NEW.reverses_transaction_id FOR UPDATE;
    IF o.status <> 'approved' OR o.type NOT IN ('field_collection', 'deposit') OR NEW.direction <> 'debit'
       OR NEW.amount_pesewas <> o.amount_pesewas OR NEW.account_id <> o.account_id OR NEW.customer_id <> o.customer_id THEN
      RAISE EXCEPTION 'reversals require an approved collection and the full original amount';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_link_guard"
  BEFORE INSERT ON "bank_transaction"
  FOR EACH ROW EXECUTE FUNCTION "bank_transaction_link_guard"();
--> statement-breakpoint
-- Journals, postings and receipts are append-only.
CREATE OR REPLACE FUNCTION "financial_record_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ledger_journal_append_only" BEFORE UPDATE OR DELETE ON "ledger_journal" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "ledger_journal_no_truncate" BEFORE TRUNCATE ON "ledger_journal" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "ledger_posting_append_only" BEFORE UPDATE OR DELETE ON "ledger_posting" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "ledger_posting_no_truncate" BEFORE TRUNCATE ON "ledger_posting" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "financial_receipt_append_only" BEFORE UPDATE OR DELETE ON "financial_receipt" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "financial_receipt_no_truncate" BEFORE TRUNCATE ON "financial_receipt" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
-- A journal records an approved transaction, by its independent reviewer.
CREATE OR REPLACE FUNCTION "ledger_journal_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t "bank_transaction"%ROWTYPE;
BEGIN
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF t.status <> 'approved' OR t.reviewed_by IS DISTINCT FROM NEW.approved_by OR NEW.approved_by = t.initiated_by THEN
    RAISE EXCEPTION 'journals post only independently approved transactions';
  END IF;
  IF (t.type = 'reversal') <> (NEW.kind = 'reversal') OR (NEW.kind = 'collection' AND t.type NOT IN ('field_collection', 'deposit')) THEN
    RAISE EXCEPTION 'journal kind does not match the transaction type';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ledger_journal_insert_guard" BEFORE INSERT ON "ledger_journal" FOR EACH ROW EXECUTE FUNCTION "ledger_journal_insert_guard"();
--> statement-breakpoint
-- Each posting matches its journal and transaction; customer debits never overdraw.
CREATE OR REPLACE FUNCTION "ledger_posting_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE j "ledger_journal"%ROWTYPE; t "bank_transaction"%ROWTYPE; balance bigint;
BEGIN
  SELECT * INTO j FROM "ledger_journal" WHERE id = NEW.journal_id;
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF j.transaction_id <> NEW.transaction_id OR NEW.posted_at <> j.posted_at OR NEW.amount_pesewas <> t.amount_pesewas THEN
    RAISE EXCEPTION 'posting does not match its journal and transaction';
  END IF;
  IF NEW.ledger_account = 'customer_deposits' THEN
    IF NEW.bank_account_id <> t.account_id THEN
      RAISE EXCEPTION 'posting account does not match the transaction account';
    END IF;
    IF NEW.direction = 'debit' THEN
      PERFORM 1 FROM "bank_account" WHERE id = NEW.bank_account_id FOR UPDATE;
      SELECT coalesce(sum(CASE WHEN direction = 'credit' THEN amount_pesewas ELSE -amount_pesewas END), 0) INTO balance
        FROM "ledger_posting" WHERE bank_account_id = NEW.bank_account_id;
      IF balance < NEW.amount_pesewas THEN
        RAISE EXCEPTION 'insufficient ledger balance for this debit';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "ledger_posting_insert_guard" BEFORE INSERT ON "ledger_posting" FOR EACH ROW EXECUTE FUNCTION "ledger_posting_insert_guard"();
--> statement-breakpoint
-- At commit every journal must have balanced debit and credit lines.
CREATE OR REPLACE FUNCTION "ledger_journal_balanced"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE jid uuid; debits bigint; credits bigint; lines int;
BEGIN
  jid := CASE WHEN TG_TABLE_NAME = 'ledger_journal' THEN NEW.id ELSE NEW.journal_id END;
  SELECT count(*), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'debit'), 0), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'credit'), 0)
    INTO lines, debits, credits FROM "ledger_posting" WHERE journal_id = jid;
  IF lines < 2 OR debits <> credits THEN
    RAISE EXCEPTION 'ledger journal % is not balanced', jid;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "ledger_journal_balanced" AFTER INSERT ON "ledger_journal" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_journal_balanced"();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "ledger_posting_balanced" AFTER INSERT ON "ledger_posting" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_journal_balanced"();
--> statement-breakpoint
-- A receipt is issued only for an approved collection, matching its journal.
CREATE OR REPLACE FUNCTION "financial_receipt_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t "bank_transaction"%ROWTYPE;
BEGIN
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF t.status <> 'approved' OR t.type NOT IN ('field_collection', 'deposit') OR NEW.amount_pesewas <> t.amount_pesewas
     OR NEW.customer_id <> t.customer_id OR NEW.account_id <> t.account_id OR NEW.approved_by IS DISTINCT FROM t.reviewed_by
     OR NOT EXISTS (SELECT 1 FROM "ledger_journal" WHERE id = NEW.journal_id AND transaction_id = NEW.transaction_id) THEN
    RAISE EXCEPTION 'receipts are issued only for approved, posted collections';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "financial_receipt_insert_guard" BEFORE INSERT ON "financial_receipt" FOR EACH ROW EXECUTE FUNCTION "financial_receipt_insert_guard"();
