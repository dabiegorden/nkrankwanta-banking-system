-- Fix for 0007: PL/pgSQL resolves every NEW.<column> reference, so one shared
-- guard cannot mention field_visit-only columns. Each table gets its own guard.
CREATE OR REPLACE FUNCTION "field_assignment_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.customer_id <> OLD.customer_id OR NEW.assigned_by <> OLD.assigned_by THEN
    RAISE EXCEPTION 'field_assignment identity fields are immutable';
  END IF;
  IF OLD.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'completed or cancelled field assignments cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "field_visit_immutable_identity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.reference <> OLD.reference OR NEW.customer_id <> OLD.customer_id OR NEW.collector_id <> OLD.collector_id
     OR NEW.assignment_id IS DISTINCT FROM OLD.assignment_id OR NEW.visited_at <> OLD.visited_at
     OR NEW.recorded_at <> OLD.recorded_at OR NEW.outcome <> OLD.outcome OR NEW.notes <> OLD.notes
     OR NEW.client_submission_id IS DISTINCT FROM OLD.client_submission_id THEN
    RAISE EXCEPTION 'field_visit submissions are immutable';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER "field_assignment_identity_guard" ON "field_assignment";
--> statement-breakpoint
DROP TRIGGER "field_visit_identity_guard" ON "field_visit";
--> statement-breakpoint
DROP FUNCTION "field_record_immutable_identity"();
--> statement-breakpoint
CREATE TRIGGER "field_assignment_identity_guard"
  BEFORE UPDATE ON "field_assignment"
  FOR EACH ROW EXECUTE FUNCTION "field_assignment_immutable_identity"();
--> statement-breakpoint
CREATE TRIGGER "field_visit_identity_guard"
  BEFORE UPDATE ON "field_visit"
  FOR EACH ROW EXECUTE FUNCTION "field_visit_immutable_identity"();
