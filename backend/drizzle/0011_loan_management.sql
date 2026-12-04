CREATE SEQUENCE "public"."loan_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "loan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('LN-' || lpad(nextval('loan_reference_seq')::text, 6, '0')) NOT NULL,
	"customer_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"requested_principal_pesewas" bigint NOT NULL,
	"approved_principal_pesewas" bigint,
	"annual_rate_bps" integer NOT NULL,
	"interest_method" text DEFAULT 'flat' NOT NULL,
	"term_months" integer NOT NULL,
	"repayment_frequency" text DEFAULT 'monthly' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"recorded_by" text NOT NULL,
	"submitted_at" timestamp with time zone,
	"assigned_reviewer_id" text,
	"assigned_reviewer_at" timestamp with time zone,
	"assigned_reviewer_by" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_decision" text,
	"decision_reason" text,
	"appraisal_notes" text,
	"disbursement_transaction_id" uuid,
	"disbursed_at" timestamp with time zone,
	"disbursed_on" date,
	"completed_at" timestamp with time zone,
	"request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_status_check" CHECK ("loan"."status" in ('draft', 'pending_review', 'approved', 'rejected', 'pending_disbursement', 'active', 'completed')),
	CONSTRAINT "loan_principal_check" CHECK ("loan"."requested_principal_pesewas" between 10000 and 10000000),
	CONSTRAINT "loan_approved_principal_check" CHECK ("loan"."approved_principal_pesewas" is null or ("loan"."approved_principal_pesewas" > 0 and "loan"."approved_principal_pesewas" <= "loan"."requested_principal_pesewas")),
	CONSTRAINT "loan_rate_check" CHECK ("loan"."annual_rate_bps" between 0 and 6000),
	CONSTRAINT "loan_term_check" CHECK ("loan"."term_months" between 1 and 36),
	CONSTRAINT "loan_method_check" CHECK ("loan"."interest_method" = 'flat'),
	CONSTRAINT "loan_frequency_check" CHECK ("loan"."repayment_frequency" = 'monthly'),
	CONSTRAINT "loan_purpose_check" CHECK (length(trim("loan"."purpose")) between 3 and 80),
	CONSTRAINT "loan_reviewer_check" CHECK ("loan"."assigned_reviewer_id" is null or "loan"."assigned_reviewer_id" <> "loan"."recorded_by"),
	CONSTRAINT "loan_maker_checker" CHECK ("loan"."reviewed_by" is null or "loan"."reviewed_by" <> "loan"."recorded_by"),
	CONSTRAINT "loan_decision_check" CHECK ("loan"."review_decision" is null or "loan"."review_decision" in ('approved', 'rejected', 'returned')),
	CONSTRAINT "loan_approved_fields_check" CHECK ("loan"."status" not in ('approved', 'pending_disbursement', 'active', 'completed') or ("loan"."approved_principal_pesewas" is not null and "loan"."reviewed_by" is not null and "loan"."review_decision" = 'approved')),
	CONSTRAINT "loan_disbursed_fields_check" CHECK (("loan"."status" in ('active', 'completed')) = ("loan"."disbursed_at" is not null and "loan"."disbursed_on" is not null and "loan"."disbursement_transaction_id" is not null)),
	CONSTRAINT "loan_completed_check" CHECK (("loan"."status" = 'completed') = ("loan"."completed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "loan_installment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"due_date" date NOT NULL,
	"principal_pesewas" bigint NOT NULL,
	"interest_pesewas" bigint NOT NULL,
	"total_pesewas" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_installment_number_check" CHECK ("loan_installment"."number" between 1 and 36),
	CONSTRAINT "loan_installment_amounts_check" CHECK ("loan_installment"."principal_pesewas" >= 0 and "loan_installment"."interest_pesewas" >= 0 and "loan_installment"."total_pesewas" > 0 and "loan_installment"."total_pesewas" = "loan_installment"."principal_pesewas" + "loan_installment"."interest_pesewas")
);
--> statement-breakpoint
CREATE TABLE "loan_repayment_allocation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"loan_id" uuid NOT NULL,
	"installment_id" uuid NOT NULL,
	"principal_pesewas" bigint NOT NULL,
	"interest_pesewas" bigint NOT NULL,
	"allocated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loan_allocation_amounts_check" CHECK ("loan_repayment_allocation"."principal_pesewas" >= 0 and "loan_repayment_allocation"."interest_pesewas" >= 0 and "loan_repayment_allocation"."principal_pesewas" + "loan_repayment_allocation"."interest_pesewas" > 0)
);
--> statement-breakpoint
ALTER TABLE "ledger_journal" DROP CONSTRAINT "ledger_journal_kind_check";--> statement-breakpoint
ALTER TABLE "ledger_posting" DROP CONSTRAINT "ledger_posting_account_check";--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD COLUMN "loan_id" uuid;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_account_id_bank_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_recorded_by_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_assigned_reviewer_id_user_id_fk" FOREIGN KEY ("assigned_reviewer_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_assigned_reviewer_by_user_id_fk" FOREIGN KEY ("assigned_reviewer_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan" ADD CONSTRAINT "loan_disbursement_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("disbursement_transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_installment" ADD CONSTRAINT "loan_installment_loan_id_loan_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayment_allocation" ADD CONSTRAINT "loan_repayment_allocation_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayment_allocation" ADD CONSTRAINT "loan_repayment_allocation_loan_id_loan_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_repayment_allocation" ADD CONSTRAINT "loan_repayment_allocation_installment_id_loan_installment_id_fk" FOREIGN KEY ("installment_id") REFERENCES "public"."loan_installment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "loan_reference_uq" ON "loan" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_request_key_uq" ON "loan" USING btree ("request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_disbursement_uq" ON "loan" USING btree ("disbursement_transaction_id");--> statement-breakpoint
CREATE INDEX "loan_customer_idx" ON "loan" USING btree ("customer_id","status");--> statement-breakpoint
CREATE INDEX "loan_status_idx" ON "loan" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "loan_reviewer_idx" ON "loan" USING btree ("assigned_reviewer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_installment_number_uq" ON "loan_installment" USING btree ("loan_id","number");--> statement-breakpoint
CREATE INDEX "loan_installment_due_idx" ON "loan_installment" USING btree ("due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_allocation_line_uq" ON "loan_repayment_allocation" USING btree ("transaction_id","installment_id");--> statement-breakpoint
CREATE INDEX "loan_allocation_loan_idx" ON "loan_repayment_allocation" USING btree ("loan_id");--> statement-breakpoint
CREATE INDEX "loan_allocation_installment_idx" ON "loan_repayment_allocation" USING btree ("installment_id");--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_loan_id_loan_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_transaction_loan_idx" ON "bank_transaction" USING btree ("loan_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_disbursement_open_uq" ON "bank_transaction" USING btree ("loan_id") WHERE "bank_transaction"."type" = 'loan_disbursement' and "bank_transaction"."status" in ('pending_verification', 'approved');--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_loan_link_check" CHECK (("bank_transaction"."type" in ('loan_disbursement', 'loan_repayment')) = ("bank_transaction"."loan_id" is not null));--> statement-breakpoint
ALTER TABLE "ledger_journal" ADD CONSTRAINT "ledger_journal_kind_check" CHECK ("ledger_journal"."kind" in ('collection', 'reversal', 'loan_disbursement', 'loan_repayment'));--> statement-breakpoint
ALTER TABLE "ledger_posting" ADD CONSTRAINT "ledger_posting_account_check" CHECK ("ledger_posting"."ledger_account" in ('customer_deposits', 'field_cash_clearing', 'loan_principal_receivable', 'loan_interest_income'));--> statement-breakpoint
-- ---------------------------------------------------------------------------
-- Phase 9D loan guards (hand-written; the statements above are generated).
-- ---------------------------------------------------------------------------
-- 0009's identity guard, now also freezing the loan link.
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
     OR NEW.reverses_transaction_id IS DISTINCT FROM OLD.reverses_transaction_id
     OR NEW.loan_id IS DISTINCT FROM OLD.loan_id THEN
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
  IF NEW.status = 'reversed' AND (OLD.type IN ('loan_disbursement', 'loan_repayment') OR NOT EXISTS (
       SELECT 1 FROM "bank_transaction" r WHERE r.reverses_transaction_id = NEW.id AND r.status = 'approved')) THEN
    RAISE EXCEPTION 'a transaction is reversed only by an approved reversal';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- New corrections, reversals and loan transactions must link to an eligible original or loan.
CREATE OR REPLACE FUNCTION "bank_transaction_link_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE o "bank_transaction"%ROWTYPE; l "loan"%ROWTYPE;
BEGIN
  IF NEW.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'bank_transaction records are created pending verification';
  END IF;
  IF NEW.corrects_transaction_id IS NOT NULL THEN
    SELECT * INTO o FROM "bank_transaction" WHERE id = NEW.corrects_transaction_id FOR UPDATE;
    IF o.status <> 'rejected' OR NOT o.correction_requested OR o.collector_id IS DISTINCT FROM NEW.collector_id
       OR o.customer_id <> NEW.customer_id OR o.type = 'reversal' OR o.type <> NEW.type OR o.loan_id IS DISTINCT FROM NEW.loan_id THEN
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
  IF NEW.loan_id IS NOT NULL THEN
    SELECT * INTO l FROM "loan" WHERE id = NEW.loan_id FOR SHARE;
    IF l.customer_id <> NEW.customer_id OR l.account_id <> NEW.account_id OR NEW.direction <> 'credit' THEN
      RAISE EXCEPTION 'loan transactions must match the loan customer and designated account';
    END IF;
    IF NEW.type = 'loan_disbursement' AND (l.status <> 'pending_disbursement' OR NEW.amount_pesewas <> l.approved_principal_pesewas) THEN
      RAISE EXCEPTION 'a disbursement requires an approved loan awaiting disbursement and its approved principal';
    END IF;
    IF NEW.type = 'loan_repayment' AND l.status <> 'active' THEN
      RAISE EXCEPTION 'repayments are accepted only for active loans';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Journal kind matches the transaction type.
CREATE OR REPLACE FUNCTION "ledger_journal_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t "bank_transaction"%ROWTYPE;
BEGIN
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF t.status <> 'approved' OR t.reviewed_by IS DISTINCT FROM NEW.approved_by OR NEW.approved_by = t.initiated_by THEN
    RAISE EXCEPTION 'journals post only independently approved transactions';
  END IF;
  IF NEW.kind <> (CASE WHEN t.type IN ('field_collection', 'deposit') THEN 'collection' ELSE t.type END) THEN
    RAISE EXCEPTION 'journal kind does not match the transaction type';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Postings match their journal and transaction. A repayment splits into
-- principal and interest lines (each at most the amount; the deferred
-- balance check fixes the total) and never touches customer deposits.
CREATE OR REPLACE FUNCTION "ledger_posting_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE j "ledger_journal"%ROWTYPE; t "bank_transaction"%ROWTYPE; balance bigint;
BEGIN
  SELECT * INTO j FROM "ledger_journal" WHERE id = NEW.journal_id;
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF j.transaction_id <> NEW.transaction_id OR NEW.posted_at <> j.posted_at
     OR (t.type = 'loan_repayment' AND NEW.amount_pesewas > t.amount_pesewas)
     OR (t.type <> 'loan_repayment' AND NEW.amount_pesewas <> t.amount_pesewas) THEN
    RAISE EXCEPTION 'posting does not match its journal and transaction';
  END IF;
  IF (NEW.ledger_account IN ('loan_principal_receivable', 'loan_interest_income') AND t.type NOT IN ('loan_disbursement', 'loan_repayment'))
     OR (NEW.ledger_account = 'loan_interest_income' AND (t.type <> 'loan_repayment' OR NEW.direction <> 'credit'))
     OR (NEW.ledger_account = 'customer_deposits' AND t.type = 'loan_repayment')
     OR (NEW.ledger_account = 'field_cash_clearing' AND t.type = 'loan_disbursement') THEN
    RAISE EXCEPTION 'posting ledger account does not suit the transaction type';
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
-- Balanced, and the journal total equals the transaction amount.
CREATE OR REPLACE FUNCTION "ledger_journal_assert_balanced"(jid uuid) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE debits bigint; credits bigint; lines int; amount bigint;
BEGIN
  SELECT count(*), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'debit'), 0), coalesce(sum(amount_pesewas) FILTER (WHERE direction = 'credit'), 0)
    INTO lines, debits, credits FROM "ledger_posting" WHERE journal_id = jid;
  SELECT t.amount_pesewas INTO amount FROM "ledger_journal" j JOIN "bank_transaction" t ON t.id = j.transaction_id WHERE j.id = jid;
  IF lines < 2 OR debits <> credits OR debits <> amount THEN
    RAISE EXCEPTION 'ledger journal % is not balanced', jid;
  END IF;
END;
$$;
--> statement-breakpoint
-- Receipts: approved, posted collections and loan repayments.
CREATE OR REPLACE FUNCTION "financial_receipt_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t "bank_transaction"%ROWTYPE;
BEGIN
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  IF t.status <> 'approved' OR t.type NOT IN ('field_collection', 'deposit', 'loan_repayment') OR NEW.amount_pesewas <> t.amount_pesewas
     OR NEW.customer_id <> t.customer_id OR NEW.account_id <> t.account_id OR NEW.approved_by IS DISTINCT FROM t.reviewed_by
     OR NOT EXISTS (SELECT 1 FROM "ledger_journal" WHERE id = NEW.journal_id AND transaction_id = NEW.transaction_id) THEN
    RAISE EXCEPTION 'receipts are issued only for approved, posted collections and repayments';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Loan lifecycle: centralized transitions, frozen terms after the draft
-- stage, frozen decisions, and completion only when fully settled.
CREATE OR REPLACE FUNCTION "loan_update_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE scheduled bigint; settled bigint; d "bank_transaction"%ROWTYPE;
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.recorded_by <> OLD.recorded_by OR NEW.request_key IS DISTINCT FROM OLD.request_key
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'loan identity is immutable';
  END IF;
  IF OLD.status <> 'draft' AND (NEW.customer_id <> OLD.customer_id OR NEW.account_id <> OLD.account_id OR NEW.purpose <> OLD.purpose
     OR NEW.requested_principal_pesewas <> OLD.requested_principal_pesewas OR NEW.annual_rate_bps <> OLD.annual_rate_bps
     OR NEW.term_months <> OLD.term_months OR NEW.interest_method <> OLD.interest_method OR NEW.repayment_frequency <> OLD.repayment_frequency) THEN
    RAISE EXCEPTION 'loan terms can be edited only while the application is a draft';
  END IF;
  IF OLD.approved_principal_pesewas IS NOT NULL AND NEW.approved_principal_pesewas IS DISTINCT FROM OLD.approved_principal_pesewas THEN
    RAISE EXCEPTION 'approved loan terms are immutable';
  END IF;
  IF OLD.status NOT IN ('draft', 'pending_review') AND (NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.review_decision IS DISTINCT FROM OLD.review_decision OR NEW.decision_reason IS DISTINCT FROM OLD.decision_reason
     OR NEW.assigned_reviewer_id IS DISTINCT FROM OLD.assigned_reviewer_id) THEN
    RAISE EXCEPTION 'a decided loan review cannot be changed';
  END IF;
  IF OLD.disbursed_at IS NOT NULL AND (NEW.disbursed_at IS DISTINCT FROM OLD.disbursed_at OR NEW.disbursed_on IS DISTINCT FROM OLD.disbursed_on
     OR NEW.disbursement_transaction_id IS DISTINCT FROM OLD.disbursement_transaction_id) THEN
    RAISE EXCEPTION 'loan disbursement records are immutable';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'draft' AND NEW.status = 'pending_review')
    OR (OLD.status = 'pending_review' AND NEW.status IN ('approved', 'rejected', 'draft'))
    OR (OLD.status = 'approved' AND NEW.status = 'pending_disbursement')
    OR (OLD.status = 'pending_disbursement' AND NEW.status IN ('active', 'approved'))
    OR (OLD.status = 'active' AND NEW.status = 'completed')) THEN
    RAISE EXCEPTION 'invalid loan status transition % -> %', OLD.status, NEW.status;
  END IF;
  IF OLD.status = 'pending_review' AND NEW.status IN ('approved', 'rejected', 'draft') AND (NEW.reviewed_by IS NULL OR NEW.reviewed_by = NEW.recorded_by) THEN
    RAISE EXCEPTION 'a loan decision requires an independent reviewer';
  END IF;
  IF NEW.status = 'rejected' AND OLD.status = 'pending_review' AND coalesce(length(trim(NEW.decision_reason)), 0) < 10 THEN
    RAISE EXCEPTION 'a loan rejection requires a reason';
  END IF;
  IF NEW.status = 'active' AND OLD.status = 'pending_disbursement' THEN
    SELECT * INTO d FROM "bank_transaction" WHERE id = NEW.disbursement_transaction_id;
    IF d.status <> 'approved' OR d.type <> 'loan_disbursement' OR d.loan_id <> NEW.id OR d.amount_pesewas <> NEW.approved_principal_pesewas THEN
      RAISE EXCEPTION 'a loan is activated only by its approved disbursement';
    END IF;
  END IF;
  IF NEW.status = 'completed' AND OLD.status = 'active' THEN
    SELECT coalesce(sum(total_pesewas), 0) INTO scheduled FROM "loan_installment" WHERE loan_id = NEW.id;
    SELECT coalesce(sum(principal_pesewas + interest_pesewas), 0) INTO settled FROM "loan_repayment_allocation" WHERE loan_id = NEW.id;
    IF scheduled = 0 OR settled <> scheduled THEN
      RAISE EXCEPTION 'a loan is completed only when fully repaid';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "loan_update_guard" BEFORE UPDATE ON "loan" FOR EACH ROW EXECUTE FUNCTION "loan_update_guard"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "loan_no_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'loan records cannot be deleted';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "loan_no_delete" BEFORE DELETE ON "loan" FOR EACH ROW EXECUTE FUNCTION "loan_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "loan_no_truncate" BEFORE TRUNCATE ON "loan" FOR EACH STATEMENT EXECUTE FUNCTION "loan_no_delete"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "loan_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status NOT IN ('draft', 'pending_review') OR NEW.approved_principal_pesewas IS NOT NULL OR NEW.reviewed_by IS NOT NULL OR NEW.disbursed_at IS NOT NULL THEN
    RAISE EXCEPTION 'loans are created as draft or pending review applications';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "loan_insert_guard" BEFORE INSERT ON "loan" FOR EACH ROW EXECUTE FUNCTION "loan_insert_guard"();
--> statement-breakpoint
-- Instalments and allocations are append-only.
CREATE TRIGGER "loan_installment_append_only" BEFORE UPDATE OR DELETE ON "loan_installment" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "loan_installment_no_truncate" BEFORE TRUNCATE ON "loan_installment" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "loan_allocation_append_only" BEFORE UPDATE OR DELETE ON "loan_repayment_allocation" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "loan_allocation_no_truncate" BEFORE TRUNCATE ON "loan_repayment_allocation" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
-- Instalments are written once, for an active loan that has none yet.
CREATE OR REPLACE FUNCTION "loan_installment_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE l "loan"%ROWTYPE;
BEGIN
  SELECT * INTO l FROM "loan" WHERE id = NEW.loan_id;
  IF l.status <> 'active' OR NEW.number > l.term_months
     OR EXISTS (SELECT 1 FROM "loan_repayment_allocation" WHERE loan_id = NEW.loan_id) THEN
    RAISE EXCEPTION 'instalments are created only when an approved disbursement activates the loan';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "loan_installment_insert_guard" BEFORE INSERT ON "loan_installment" FOR EACH ROW EXECUTE FUNCTION "loan_installment_insert_guard"();
--> statement-breakpoint
-- At commit the schedule is complete and reconciles exactly with the terms.
CREATE OR REPLACE FUNCTION "loan_schedule_complete"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE l "loan"%ROWTYPE; n int; p bigint; i bigint; expected bigint;
BEGIN
  SELECT * INTO l FROM "loan" WHERE id = NEW.loan_id;
  SELECT count(*), coalesce(sum(principal_pesewas), 0), coalesce(sum(interest_pesewas), 0) INTO n, p, i FROM "loan_installment" WHERE loan_id = NEW.loan_id;
  expected := round(l.approved_principal_pesewas::numeric * l.annual_rate_bps * l.term_months / 120000)::bigint;
  IF n <> l.term_months OR p <> l.approved_principal_pesewas OR i <> expected THEN
    RAISE EXCEPTION 'loan % schedule does not reconcile with its approved terms', NEW.loan_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "loan_schedule_complete" AFTER INSERT ON "loan_installment" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loan_schedule_complete"();
--> statement-breakpoint
-- Allocations: an approved repayment of the same loan, never beyond the instalment's principal or interest.
CREATE OR REPLACE FUNCTION "loan_allocation_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE t "bank_transaction"%ROWTYPE; s "loan_installment"%ROWTYPE; paid_p bigint; paid_i bigint;
BEGIN
  SELECT * INTO t FROM "bank_transaction" WHERE id = NEW.transaction_id;
  SELECT * INTO s FROM "loan_installment" WHERE id = NEW.installment_id FOR UPDATE;
  IF t.status <> 'approved' OR t.type <> 'loan_repayment' OR t.loan_id <> NEW.loan_id OR s.loan_id <> NEW.loan_id THEN
    RAISE EXCEPTION 'allocations record approved repayments of the same loan';
  END IF;
  SELECT coalesce(sum(principal_pesewas), 0), coalesce(sum(interest_pesewas), 0) INTO paid_p, paid_i
    FROM "loan_repayment_allocation" WHERE installment_id = NEW.installment_id;
  IF paid_p + NEW.principal_pesewas > s.principal_pesewas OR paid_i + NEW.interest_pesewas > s.interest_pesewas THEN
    RAISE EXCEPTION 'allocation exceeds the instalment obligation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "loan_allocation_insert_guard" BEFORE INSERT ON "loan_repayment_allocation" FOR EACH ROW EXECUTE FUNCTION "loan_allocation_insert_guard"();
--> statement-breakpoint
-- At commit a repayment's allocations equal its amount and its journal's principal and interest lines.
CREATE OR REPLACE FUNCTION "loan_allocation_reconciled"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE amount bigint; p bigint; i bigint; posted_p bigint; posted_i bigint;
BEGIN
  SELECT amount_pesewas INTO amount FROM "bank_transaction" WHERE id = NEW.transaction_id;
  SELECT coalesce(sum(principal_pesewas), 0), coalesce(sum(interest_pesewas), 0) INTO p, i FROM "loan_repayment_allocation" WHERE transaction_id = NEW.transaction_id;
  SELECT coalesce(sum(amount_pesewas) FILTER (WHERE ledger_account = 'loan_principal_receivable' AND direction = 'credit'), 0),
         coalesce(sum(amount_pesewas) FILTER (WHERE ledger_account = 'loan_interest_income' AND direction = 'credit'), 0)
    INTO posted_p, posted_i FROM "ledger_posting" WHERE transaction_id = NEW.transaction_id;
  IF p + i <> amount OR p <> posted_p OR i <> posted_i THEN
    RAISE EXCEPTION 'repayment % allocations do not reconcile with its amount and journal', NEW.transaction_id;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "loan_allocation_reconciled" AFTER INSERT ON "loan_repayment_allocation" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "loan_allocation_reconciled"();
