-- Financial identity of a transaction never changes once submitted: amount,
-- reference, ownership, maker, collector, type, timing and idempotency key.
-- Phase 9C may change only workflow fields (status, review columns).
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
     OR NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint THEN
    RAISE EXCEPTION 'bank_transaction financial fields are immutable';
  END IF;
  IF OLD.status <> 'pending_verification' AND NEW.status = 'pending_verification' THEN
    RAISE EXCEPTION 'a decided bank_transaction cannot return to pending verification';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_identity_guard"
  BEFORE UPDATE ON "bank_transaction"
  FOR EACH ROW EXECUTE FUNCTION "bank_transaction_immutable_identity"();
--> statement-breakpoint
-- No application path deletes transactions. At the database level, decided
-- (approved, rejected or reversed) records can never be deleted.
CREATE OR REPLACE FUNCTION "bank_transaction_no_decided_delete"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending_verification' THEN
    RAISE EXCEPTION 'decided bank_transaction records cannot be deleted';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_delete_guard"
  BEFORE DELETE ON "bank_transaction"
  FOR EACH ROW EXECUTE FUNCTION "bank_transaction_no_decided_delete"();
--> statement-breakpoint
CREATE TRIGGER "bank_transaction_no_truncate"
  BEFORE TRUNCATE ON "bank_transaction"
  FOR EACH STATEMENT EXECUTE FUNCTION "banking_audit_event_append_only"();
--> statement-breakpoint
-- Assignment and visit references and their collector/customer links are fixed.
CREATE OR REPLACE FUNCTION "field_record_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.customer_id <> OLD.customer_id THEN
    RAISE EXCEPTION '% identity fields are immutable', TG_TABLE_NAME;
  END IF;
  IF TG_TABLE_NAME = 'field_visit' AND (NEW.collector_id <> OLD.collector_id OR NEW.visited_at <> OLD.visited_at
     OR NEW.recorded_at <> OLD.recorded_at OR NEW.outcome <> OLD.outcome) THEN
    RAISE EXCEPTION 'field_visit submissions are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "field_assignment_identity_guard"
  BEFORE UPDATE ON "field_assignment"
  FOR EACH ROW EXECUTE FUNCTION "field_record_immutable_identity"();
--> statement-breakpoint
CREATE TRIGGER "field_visit_identity_guard"
  BEFORE UPDATE ON "field_visit"
  FOR EACH ROW EXECUTE FUNCTION "field_record_immutable_identity"();
--> statement-breakpoint
-- Operational profiles for Collectors that already exist (non-destructive, idempotent).
INSERT INTO "collector_profile" ("user_id")
SELECT "id" FROM "user" WHERE "role" = 'collector' ORDER BY "created_at"
ON CONFLICT DO NOTHING;
