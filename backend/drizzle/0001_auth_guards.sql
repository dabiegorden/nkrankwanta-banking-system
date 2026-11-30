-- Authoritative role and account-status values (mirrors src/libs/access.js).
ALTER TABLE "user" ADD CONSTRAINT "user_role_check"
  CHECK ("role" IN ('administrator', 'bank_officer', 'collector', 'customer'));
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_status_check"
  CHECK ("status" IN ('active', 'inactive', 'suspended', 'archived'));
--> statement-breakpoint
-- The authentication audit log is append-only at the database level.
CREATE OR REPLACE FUNCTION "auth_audit_event_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'auth_audit_event is append-only';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "auth_audit_event_no_update_delete"
  BEFORE UPDATE OR DELETE ON "auth_audit_event"
  FOR EACH ROW EXECUTE FUNCTION "auth_audit_event_append_only"();
--> statement-breakpoint
CREATE TRIGGER "auth_audit_event_no_truncate"
  BEFORE TRUNCATE ON "auth_audit_event"
  FOR EACH STATEMENT EXECUTE FUNCTION "auth_audit_event_append_only"();
