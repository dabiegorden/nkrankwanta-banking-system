-- The banking audit trail is append-only at the database level.
CREATE OR REPLACE FUNCTION "banking_audit_event_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'banking_audit_event is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "banking_audit_event_no_update_delete"
  BEFORE UPDATE OR DELETE ON "banking_audit_event"
  FOR EACH ROW EXECUTE FUNCTION "banking_audit_event_append_only"();
--> statement-breakpoint
CREATE TRIGGER "banking_audit_event_no_truncate"
  BEFORE TRUNCATE ON "banking_audit_event"
  FOR EACH STATEMENT EXECUTE FUNCTION "banking_audit_event_append_only"();
--> statement-breakpoint
-- Account identity is immutable: ownership, number and currency never change.
CREATE OR REPLACE FUNCTION "bank_account_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.customer_id <> OLD.customer_id OR NEW.account_number <> OLD.account_number
     OR NEW.currency <> OLD.currency OR NEW.opened_on <> OLD.opened_on OR NEW.created_by <> OLD.created_by THEN
    RAISE EXCEPTION 'bank_account identity fields are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "bank_account_identity_guard"
  BEFORE UPDATE ON "bank_account"
  FOR EACH ROW EXECUTE FUNCTION "bank_account_immutable_identity"();
--> statement-breakpoint
-- Customer references and portal links are never reassigned once set.
CREATE OR REPLACE FUNCTION "customer_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.registered_by <> OLD.registered_by
     OR (OLD.portal_user_id IS NOT NULL AND NEW.portal_user_id IS DISTINCT FROM OLD.portal_user_id) THEN
    RAISE EXCEPTION 'customer identity fields are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "customer_identity_guard"
  BEFORE UPDATE ON "customer"
  FOR EACH ROW EXECUTE FUNCTION "customer_immutable_identity"();
