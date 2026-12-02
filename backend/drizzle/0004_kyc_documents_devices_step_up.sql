CREATE TABLE "kyc_document" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer,
	"height" integer,
	"uploaded_by" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "kyc_document_kind_check" CHECK ("kyc_document"."kind" in ('id_front', 'id_back', 'passport_photo')),
	CONSTRAINT "kyc_document_type_check" CHECK ("kyc_document"."content_type" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "kyc_document_size_check" CHECK ("kyc_document"."bytes" > 0 and "kyc_document"."bytes" <= 5242880)
);
--> statement-breakpoint
CREATE TABLE "session_device" (
	"session_id" text PRIMARY KEY NOT NULL,
	"device_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session_step_up" (
	"session_id" text PRIMARY KEY NOT NULL,
	"verified_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_device" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"device_key_hash" text NOT NULL,
	"label" text NOT NULL,
	"device_type" text NOT NULL,
	"os" text,
	"browser" text,
	"first_ip" text,
	"last_ip" text,
	"status" text DEFAULT 'active' NOT NULL,
	"blocked_by" text,
	"blocked_at" timestamp with time zone,
	"block_reason" text,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_device_status_check" CHECK ("user_device"."status" in ('active', 'blocked')),
	CONSTRAINT "user_device_type_check" CHECK ("user_device"."device_type" in ('desktop', 'mobile', 'tablet', 'unknown'))
);
--> statement-breakpoint
ALTER TABLE "kyc_document" ADD CONSTRAINT "kyc_document_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kyc_document" ADD CONSTRAINT "kyc_document_uploaded_by_user_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_device" ADD CONSTRAINT "session_device_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_device" ADD CONSTRAINT "session_device_device_id_user_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."user_device"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_step_up" ADD CONSTRAINT "session_step_up_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_device" ADD CONSTRAINT "user_device_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_device" ADD CONSTRAINT "user_device_blocked_by_user_id_fk" FOREIGN KEY ("blocked_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "kyc_document_current_uq" ON "kyc_document" USING btree ("customer_id","kind") WHERE "kyc_document"."superseded_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "kyc_document_storage_key_uq" ON "kyc_document" USING btree ("storage_key");--> statement-breakpoint
CREATE INDEX "session_device_device_idx" ON "session_device" USING btree ("device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_device_key_uq" ON "user_device" USING btree ("user_id","device_key_hash");--> statement-breakpoint
CREATE INDEX "user_device_user_idx" ON "user_device" USING btree ("user_id","last_seen_at");