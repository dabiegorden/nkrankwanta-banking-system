CREATE TABLE "notification_delivery" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent_id" uuid NOT NULL,
	"event_key" text NOT NULL,
	"channel" text NOT NULL,
	"recipient_ref" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"provider_message_id" text,
	"failure_category" text,
	"attempt_log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_delivery_channel_check" CHECK ("notification_delivery"."channel" in ('email', 'sms')),
	CONSTRAINT "notification_delivery_status_check" CHECK ("notification_delivery"."status" in ('pending', 'processing', 'accepted', 'retry_scheduled', 'failed', 'unknown', 'skipped')),
	CONSTRAINT "notification_delivery_attempts_check" CHECK ("notification_delivery"."attempts" >= 0 and "notification_delivery"."max_attempts" between 1 and 20),
	CONSTRAINT "notification_delivery_lease_check" CHECK (("notification_delivery"."status" = 'processing') = ("notification_delivery"."lease_token" is not null and "notification_delivery"."lease_expires_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "scheduled_reminder" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reminder_key" text NOT NULL,
	"reminder_type" text NOT NULL,
	"recipient_user_id" text,
	"recipient_customer_id" uuid,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"period" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_reminder_type_check" CHECK ("scheduled_reminder"."reminder_type" in ('upcoming_installment', 'overdue_installment', 'cash_declaration', 'pending_reviews')),
	CONSTRAINT "scheduled_reminder_recipient_check" CHECK ("scheduled_reminder"."recipient_user_id" is not null or "scheduled_reminder"."recipient_customer_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "system_setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "system_setting_key_check" CHECK ("system_setting"."key" in ('reports', 'delivery', 'reminders'))
);
--> statement-breakpoint
CREATE TABLE "user_notification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_key" text NOT NULL,
	"recipient_user_id" text NOT NULL,
	"category" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	CONSTRAINT "user_notification_category_check" CHECK ("user_notification"."category" in ('customer', 'account', 'field', 'transaction', 'loan', 'reconciliation', 'exception', 'reminder')),
	CONSTRAINT "user_notification_priority_check" CHECK ("user_notification"."priority" in ('low', 'normal', 'high')),
	CONSTRAINT "user_notification_title_check" CHECK (length("user_notification"."title") between 1 and 160),
	CONSTRAINT "user_notification_message_check" CHECK (length("user_notification"."message") between 1 and 600)
);
--> statement-breakpoint
ALTER TABLE "notification_delivery" ADD CONSTRAINT "notification_delivery_intent_id_banking_notification_intent_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."banking_notification_intent"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_reminder" ADD CONSTRAINT "scheduled_reminder_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_reminder" ADD CONSTRAINT "scheduled_reminder_recipient_customer_id_customer_id_fk" FOREIGN KEY ("recipient_customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "system_setting" ADD CONSTRAINT "system_setting_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification" ADD CONSTRAINT "user_notification_recipient_user_id_user_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_delivery_event_channel_uq" ON "notification_delivery" USING btree ("event_key","channel");--> statement-breakpoint
CREATE INDEX "notification_delivery_due_idx" ON "notification_delivery" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "notification_delivery_created_idx" ON "notification_delivery" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "scheduled_reminder_key_uq" ON "scheduled_reminder" USING btree ("reminder_key");--> statement-breakpoint
CREATE INDEX "scheduled_reminder_type_idx" ON "scheduled_reminder" USING btree ("reminder_type","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "user_notification_event_recipient_uq" ON "user_notification" USING btree ("event_key","recipient_user_id");--> statement-breakpoint
CREATE INDEX "user_notification_inbox_idx" ON "user_notification" USING btree ("recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "user_notification_unread_idx" ON "user_notification" USING btree ("recipient_user_id") WHERE "user_notification"."read_at" is null and "user_notification"."archived_at" is null;--> statement-breakpoint
-- Phase 9F guards (hand-written). Notifications, delivery records and
-- reminder keys are history: they are never deleted. An inbox row may only
-- gain its read/archive time; its content and recipient never change.
CREATE OR REPLACE FUNCTION "user_notification_update_guard"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.event_key <> OLD.event_key OR NEW.recipient_user_id <> OLD.recipient_user_id
     OR NEW.category <> OLD.category OR NEW.priority <> OLD.priority OR NEW.title <> OLD.title OR NEW.message <> OLD.message
     OR NEW.entity_type IS DISTINCT FROM OLD.entity_type OR NEW.entity_id IS DISTINCT FROM OLD.entity_id OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'notification content cannot be changed';
  END IF;
  IF (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at) OR (OLD.archived_at IS NOT NULL AND NEW.archived_at IS DISTINCT FROM OLD.archived_at) THEN
    RAISE EXCEPTION 'notification read and archive times are final';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "user_notification_update_guard" BEFORE UPDATE ON "user_notification" FOR EACH ROW EXECUTE FUNCTION "user_notification_update_guard"();
--> statement-breakpoint
CREATE TRIGGER "user_notification_no_delete" BEFORE DELETE ON "user_notification" FOR EACH ROW EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "user_notification_no_truncate" BEFORE TRUNCATE ON "user_notification" FOR EACH STATEMENT EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "notification_delivery_no_delete" BEFORE DELETE ON "notification_delivery" FOR EACH ROW EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "notification_delivery_no_truncate" BEFORE TRUNCATE ON "notification_delivery" FOR EACH STATEMENT EXECUTE FUNCTION "operational_record_no_delete"();
--> statement-breakpoint
CREATE TRIGGER "scheduled_reminder_append_only" BEFORE UPDATE OR DELETE ON "scheduled_reminder" FOR EACH ROW EXECUTE FUNCTION "financial_record_append_only"();
--> statement-breakpoint
CREATE TRIGGER "scheduled_reminder_no_truncate" BEFORE TRUNCATE ON "scheduled_reminder" FOR EACH STATEMENT EXECUTE FUNCTION "financial_record_append_only"();
