CREATE SEQUENCE "public"."operational_exception_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."reconciliation_batch_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "exception_note" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"exception_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"author_role" text NOT NULL,
	"kind" text NOT NULL,
	"visibility" text DEFAULT 'internal' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exception_note_kind_check" CHECK ("exception_note"."kind" in ('created', 'note', 'clarification_request', 'clarification_response', 'assignment', 'escalation', 'resolution')),
	CONSTRAINT "exception_note_visibility_check" CHECK ("exception_note"."visibility" in ('internal', 'collector')),
	CONSTRAINT "exception_note_body_check" CHECK (length(trim("exception_note"."body")) between 3 and 2000)
);
--> statement-breakpoint
CREATE TABLE "operational_exception" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('EXC-' || lpad(nextval('operational_exception_reference_seq')::text, 6, '0')) NOT NULL,
	"category" text NOT NULL,
	"severity" text DEFAULT 'medium' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"discrepancy_pesewas" bigint,
	"batch_id" uuid,
	"transaction_id" uuid,
	"loan_id" uuid,
	"assignment_id" uuid,
	"account_id" uuid,
	"reported_by" text NOT NULL,
	"assigned_to" text,
	"assigned_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"resolution_outcome" text,
	"resolution_notes" text,
	"auto_key" text,
	"request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operational_exception_category_check" CHECK ("operational_exception"."category" in ('reconciliation_discrepancy', 'cash_shortage', 'cash_excess', 'missing_declaration', 'failed_submission', 'duplicate_suspected', 'transaction_verification', 'unresolved_correction', 'reversal_discrepancy', 'field_assignment', 'loan_processing', 'repayment_discrepancy', 'other')),
	CONSTRAINT "operational_exception_severity_check" CHECK ("operational_exception"."severity" in ('low', 'medium', 'high', 'critical')),
	CONSTRAINT "operational_exception_status_check" CHECK ("operational_exception"."status" in ('open', 'investigating', 'escalated', 'resolved')),
	CONSTRAINT "operational_exception_title_check" CHECK (length(trim("operational_exception"."title")) between 5 and 120),
	CONSTRAINT "operational_exception_description_check" CHECK (length(trim("operational_exception"."description")) between 10 and 2000),
	CONSTRAINT "operational_exception_resolved_check" CHECK (("operational_exception"."status" = 'resolved') = ("operational_exception"."resolved_by" is not null and "operational_exception"."resolved_at" is not null and "operational_exception"."resolution_outcome" is not null and length(trim(coalesce("operational_exception"."resolution_notes", ''))) >= 20)),
	CONSTRAINT "operational_exception_outcome_check" CHECK ("operational_exception"."resolution_outcome" is null or "operational_exception"."resolution_outcome" in ('explained_supported', 'cash_counted_confirmed', 'cash_returned_documented', 'correction_completed', 'record_error_no_financial_impact', 'not_an_issue'))
);
--> statement-breakpoint
CREATE TABLE "reconciliation_batch" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('REC-' || lpad(nextval('reconciliation_batch_reference_seq')::text, 6, '0')) NOT NULL,
	"collector_id" text NOT NULL,
	"reporting_date" date NOT NULL,
	"declared_pesewas" bigint NOT NULL,
	"currency" text DEFAULT 'GHS' NOT NULL,
	"declaration_notes" text DEFAULT '' NOT NULL,
	"unsynced_reported" integer DEFAULT 0 NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"assigned_reviewer_id" text,
	"assigned_reviewer_at" timestamp with time zone,
	"assigned_reviewer_by" text,
	"counted_pesewas" bigint,
	"returned_pesewas" bigint DEFAULT 0 NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_decision" text,
	"review_notes" text,
	"client_submission_id" text NOT NULL,
	"request_fingerprint" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliation_batch_status_check" CHECK ("reconciliation_batch"."status" in ('submitted', 'under_review', 'matched', 'discrepancy', 'escalated', 'resolved')),
	CONSTRAINT "reconciliation_batch_declared_check" CHECK ("reconciliation_batch"."declared_pesewas" >= 0 and "reconciliation_batch"."declared_pesewas" <= 100000000),
	CONSTRAINT "reconciliation_batch_counted_check" CHECK ("reconciliation_batch"."counted_pesewas" is null or "reconciliation_batch"."counted_pesewas" >= 0),
	CONSTRAINT "reconciliation_batch_returned_check" CHECK ("reconciliation_batch"."returned_pesewas" >= 0),
	CONSTRAINT "reconciliation_batch_currency_check" CHECK ("reconciliation_batch"."currency" = 'GHS'),
	CONSTRAINT "reconciliation_batch_unsynced_check" CHECK ("reconciliation_batch"."unsynced_reported" between 0 and 500),
	CONSTRAINT "reconciliation_batch_reviewer_check" CHECK ("reconciliation_batch"."assigned_reviewer_id" is null or "reconciliation_batch"."assigned_reviewer_id" <> "reconciliation_batch"."collector_id"),
	CONSTRAINT "reconciliation_batch_maker_checker" CHECK ("reconciliation_batch"."reviewed_by" is null or "reconciliation_batch"."reviewed_by" <> "reconciliation_batch"."collector_id"),
	CONSTRAINT "reconciliation_batch_decision_check" CHECK ("reconciliation_batch"."review_decision" is null or "reconciliation_batch"."review_decision" in ('matched', 'discrepancy', 'resolved', 'escalated')),
	CONSTRAINT "reconciliation_batch_review_check" CHECK ("reconciliation_batch"."status" in ('submitted', 'under_review') or ("reconciliation_batch"."reviewed_by" is not null and "reconciliation_batch"."counted_pesewas" is not null))
);
--> statement-breakpoint
CREATE TABLE "reconciliation_batch_item" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"transaction_id" uuid NOT NULL,
	"cash_receipt_id" uuid NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"status_at_declaration" text NOT NULL,
	"collection_method" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliation_item_amount_check" CHECK ("reconciliation_batch_item"."amount_pesewas" > 0),
	CONSTRAINT "reconciliation_item_method_check" CHECK ("reconciliation_batch_item"."collection_method" = 'cash'),
	CONSTRAINT "reconciliation_item_status_check" CHECK ("reconciliation_batch_item"."status_at_declaration" in ('pending_verification', 'approved', 'rejected', 'reversed'))
);
--> statement-breakpoint
ALTER TABLE "banking_notification_intent" DROP CONSTRAINT "banking_notification_recipient_check";--> statement-breakpoint
ALTER TABLE "banking_notification_intent" ALTER COLUMN "transaction_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "exception_note" ADD CONSTRAINT "exception_note_exception_id_operational_exception_id_fk" FOREIGN KEY ("exception_id") REFERENCES "public"."operational_exception"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exception_note" ADD CONSTRAINT "exception_note_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_batch_id_reconciliation_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reconciliation_batch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_loan_id_loan_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loan"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_assignment_id_field_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."field_assignment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_account_id_bank_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_reported_by_user_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_assigned_to_user_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "operational_exception" ADD CONSTRAINT "operational_exception_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch" ADD CONSTRAINT "reconciliation_batch_collector_id_user_id_fk" FOREIGN KEY ("collector_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch" ADD CONSTRAINT "reconciliation_batch_assigned_reviewer_id_user_id_fk" FOREIGN KEY ("assigned_reviewer_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch" ADD CONSTRAINT "reconciliation_batch_assigned_reviewer_by_user_id_fk" FOREIGN KEY ("assigned_reviewer_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch" ADD CONSTRAINT "reconciliation_batch_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch_item" ADD CONSTRAINT "reconciliation_batch_item_batch_id_reconciliation_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reconciliation_batch"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch_item" ADD CONSTRAINT "reconciliation_batch_item_transaction_id_bank_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_batch_item" ADD CONSTRAINT "reconciliation_batch_item_cash_receipt_id_bank_transaction_id_fk" FOREIGN KEY ("cash_receipt_id") REFERENCES "public"."bank_transaction"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exception_note_exception_idx" ON "exception_note" USING btree ("exception_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "operational_exception_reference_uq" ON "operational_exception" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "operational_exception_auto_open_uq" ON "operational_exception" USING btree ("auto_key") WHERE "operational_exception"."status" <> 'resolved';--> statement-breakpoint
CREATE UNIQUE INDEX "operational_exception_request_uq" ON "operational_exception" USING btree ("reported_by","request_key");--> statement-breakpoint
CREATE INDEX "operational_exception_status_idx" ON "operational_exception" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "operational_exception_assignee_idx" ON "operational_exception" USING btree ("assigned_to","status");--> statement-breakpoint
CREATE INDEX "operational_exception_batch_idx" ON "operational_exception" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "operational_exception_transaction_idx" ON "operational_exception" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_batch_reference_uq" ON "reconciliation_batch" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_batch_submission_uq" ON "reconciliation_batch" USING btree ("collector_id","client_submission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_batch_open_uq" ON "reconciliation_batch" USING btree ("collector_id","reporting_date") WHERE "reconciliation_batch"."status" in ('submitted', 'under_review');--> statement-breakpoint
CREATE INDEX "reconciliation_batch_status_idx" ON "reconciliation_batch" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE INDEX "reconciliation_batch_collector_idx" ON "reconciliation_batch" USING btree ("collector_id","reporting_date");--> statement-breakpoint
CREATE INDEX "reconciliation_batch_reviewer_idx" ON "reconciliation_batch" USING btree ("assigned_reviewer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_item_transaction_uq" ON "reconciliation_batch_item" USING btree ("transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_item_cash_receipt_uq" ON "reconciliation_batch_item" USING btree ("cash_receipt_id");--> statement-breakpoint
CREATE INDEX "reconciliation_item_batch_idx" ON "reconciliation_batch_item" USING btree ("batch_id");--> statement-breakpoint
ALTER TABLE "banking_notification_intent" ADD CONSTRAINT "banking_notification_recipient_check" CHECK ("banking_notification_intent"."recipient" in ('customer', 'collector', 'staff'));--> statement-breakpoint
-- Phase 9E guards: declarations and membership are immutable, decisions follow
-- the central transition model (src/libs/banking-rules.js), history is append-only.
CREATE OR REPLACE FUNCTION "reconciliation_batch_update_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.reference <> OLD.reference OR NEW.collector_id <> OLD.collector_id
     OR NEW.reporting_date <> OLD.reporting_date OR NEW.declared_pesewas <> OLD.declared_pesewas
     OR NEW.currency <> OLD.currency OR NEW.declaration_notes <> OLD.declaration_notes
     OR NEW.unsynced_reported <> OLD.unsynced_reported OR NEW.submitted_at <> OLD.submitted_at
     OR NEW.client_submission_id <> OLD.client_submission_id OR NEW.request_fingerprint <> OLD.request_fingerprint
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'reconciliation declarations cannot be changed after submission';
  END IF;
  IF OLD.status IN ('matched', 'resolved') THEN
    RAISE EXCEPTION 'a completed reconciliation batch cannot be changed';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'submitted' AND NEW.status = 'under_review')
    OR (OLD.status = 'under_review' AND NEW.status IN ('matched', 'discrepancy'))
    OR (OLD.status = 'discrepancy' AND NEW.status IN ('resolved', 'escalated'))
    OR (OLD.status = 'escalated' AND NEW.status = 'resolved')) THEN
    RAISE EXCEPTION 'invalid reconciliation transition % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.status = 'matched' AND (NEW.counted_pesewas IS DISTINCT FROM NEW.declared_pesewas OR NEW.returned_pesewas <> 0) THEN
    RAISE EXCEPTION 'a batch is matched only when counted cash equals the declaration';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "reconciliation_batch_update_guard" BEFORE UPDATE ON "reconciliation_batch" FOR EACH ROW EXECUTE FUNCTION "reconciliation_batch_update_guard"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "operational_record_no_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% records cannot be deleted', TG_TABLE_NAME;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "reconciliation_batch_no_delete" BEFORE DELETE ON "reconciliation_batch" FOR EACH ROW EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "reconciliation_batch_no_truncate" BEFORE TRUNCATE ON "reconciliation_batch" FOR EACH STATEMENT EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "reconciliation_item_insert_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE b record; x record;
BEGIN
  SELECT status, collector_id, created_at INTO b FROM reconciliation_batch WHERE id = NEW.batch_id;
  SELECT collector_id, channel, collection_method, amount_pesewas, type, status INTO x FROM bank_transaction WHERE id = NEW.transaction_id;
  IF b.status <> 'submitted' OR b.created_at <> now() THEN
    RAISE EXCEPTION 'batch membership is fixed when the declaration is submitted';
  END IF;
  IF x.collector_id IS DISTINCT FROM b.collector_id OR x.channel <> 'field' OR x.collection_method IS DISTINCT FROM 'cash'
     OR x.type NOT IN ('field_collection', 'deposit', 'loan_repayment') OR x.amount_pesewas <> NEW.amount_pesewas
     OR x.status <> NEW.status_at_declaration THEN
    RAISE EXCEPTION 'only the Collector''s own field cash collections can be declared, at their recorded amount';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "reconciliation_item_insert_guard" BEFORE INSERT ON "reconciliation_batch_item" FOR EACH ROW EXECUTE FUNCTION "reconciliation_item_insert_guard"();
--> statement-breakpoint
CREATE TRIGGER "reconciliation_item_append_only" BEFORE UPDATE OR DELETE ON "reconciliation_batch_item" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "reconciliation_item_no_truncate" BEFORE TRUNCATE ON "reconciliation_batch_item" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "operational_exception_update_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.reference <> OLD.reference OR NEW.category <> OLD.category OR NEW.reported_by <> OLD.reported_by
     OR NEW.created_at <> OLD.created_at OR NEW.description <> OLD.description OR NEW.title <> OLD.title
     OR NEW.discrepancy_pesewas IS DISTINCT FROM OLD.discrepancy_pesewas
     OR NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
     OR NEW.loan_id IS DISTINCT FROM OLD.loan_id OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.auto_key IS DISTINCT FROM OLD.auto_key THEN
    RAISE EXCEPTION 'an exception report cannot be rewritten; add a note instead';
  END IF;
  IF OLD.status = 'resolved' THEN
    RAISE EXCEPTION 'a resolved exception cannot be changed';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'open' AND NEW.status IN ('investigating', 'escalated', 'resolved'))
    OR (OLD.status = 'investigating' AND NEW.status IN ('escalated', 'resolved'))
    OR (OLD.status = 'escalated' AND NEW.status = 'resolved')) THEN
    RAISE EXCEPTION 'invalid exception transition % -> %', OLD.status, NEW.status;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "operational_exception_update_guard" BEFORE UPDATE ON "operational_exception" FOR EACH ROW EXECUTE FUNCTION "operational_exception_update_guard"();
--> statement-breakpoint
CREATE TRIGGER "operational_exception_no_delete" BEFORE DELETE ON "operational_exception" FOR EACH ROW EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "operational_exception_no_truncate" BEFORE TRUNCATE ON "operational_exception" FOR EACH STATEMENT EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "exception_note_append_only" BEFORE UPDATE OR DELETE ON "exception_note" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "exception_note_no_truncate" BEFORE TRUNCATE ON "exception_note" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
