CREATE SEQUENCE "public"."bank_account_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."customer_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "bank_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_number" text DEFAULT ('NKB' || lpad(nextval('bank_account_number_seq')::text, 8, '0')) NOT NULL,
	"customer_id" uuid NOT NULL,
	"type" text NOT NULL,
	"nickname" text,
	"currency" text DEFAULT 'GHS' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"opened_on" date DEFAULT current_date NOT NULL,
	"created_by" text NOT NULL,
	"request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_account_type_check" CHECK ("bank_account"."type" in ('savings', 'current', 'susu')),
	CONSTRAINT "bank_account_status_check" CHECK ("bank_account"."status" in ('active', 'dormant', 'suspended', 'closed')),
	CONSTRAINT "bank_account_currency_check" CHECK ("bank_account"."currency" = 'GHS')
);
--> statement-breakpoint
CREATE TABLE "banking_audit_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" text NOT NULL,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"result" text NOT NULL,
	"correlation_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('CUS-' || lpad(nextval('customer_reference_seq')::text, 6, '0')) NOT NULL,
	"full_name" text NOT NULL,
	"date_of_birth" date,
	"gender" text,
	"email" text,
	"phone" text NOT NULL,
	"address" text NOT NULL,
	"area" text NOT NULL,
	"occupation" text,
	"category" text DEFAULT 'individual' NOT NULL,
	"status" text DEFAULT 'pending_kyc' NOT NULL,
	"assigned_collector_id" text,
	"portal_user_id" text,
	"portal_linked_at" timestamp with time zone,
	"portal_linked_by" text,
	"registered_by" text NOT NULL,
	"request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_status_check" CHECK ("customer"."status" in ('pending_kyc', 'active', 'inactive', 'suspended', 'archived')),
	CONSTRAINT "customer_category_check" CHECK ("customer"."category" in ('individual', 'group', 'business')),
	CONSTRAINT "customer_gender_check" CHECK ("customer"."gender" is null or "customer"."gender" in ('female', 'male')),
	CONSTRAINT "customer_portal_link_check" CHECK (("customer"."portal_user_id" is null) = ("customer"."portal_linked_at" is null))
);
--> statement-breakpoint
CREATE TABLE "customer_kyc" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"status" text DEFAULT 'not_submitted' NOT NULL,
	"id_type" text,
	"id_reference" text,
	"id_document_recorded" boolean DEFAULT false NOT NULL,
	"address_confirmed" boolean DEFAULT false NOT NULL,
	"photo_on_file" boolean DEFAULT false NOT NULL,
	"next_of_kin_recorded" boolean DEFAULT false NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_kyc_status_check" CHECK ("customer_kyc"."status" in ('not_submitted', 'submitted', 'verified', 'rejected')),
	CONSTRAINT "customer_kyc_id_type_check" CHECK ("customer_kyc"."id_type" is null or "customer_kyc"."id_type" in ('ghana_card', 'passport', 'voter_id', 'drivers_licence')),
	CONSTRAINT "customer_kyc_review_check" CHECK ("customer_kyc"."reviewed_by" is null or "customer_kyc"."reviewed_by" <> "customer_kyc"."submitted_by")
);
--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_account" ADD CONSTRAINT "bank_account_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_assigned_collector_id_user_id_fk" FOREIGN KEY ("assigned_collector_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_portal_user_id_user_id_fk" FOREIGN KEY ("portal_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_portal_linked_by_user_id_fk" FOREIGN KEY ("portal_linked_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_registered_by_user_id_fk" FOREIGN KEY ("registered_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_kyc" ADD CONSTRAINT "customer_kyc_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_kyc" ADD CONSTRAINT "customer_kyc_submitted_by_user_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_kyc" ADD CONSTRAINT "customer_kyc_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_account_number_uq" ON "bank_account" USING btree ("account_number");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_account_request_key_uq" ON "bank_account" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "bank_account_customer_idx" ON "bank_account" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "bank_account_status_idx" ON "bank_account" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bank_account_type_idx" ON "bank_account" USING btree ("type");--> statement-breakpoint
CREATE INDEX "bank_account_created_idx" ON "bank_account" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "banking_audit_entity_idx" ON "banking_audit_event" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "banking_audit_actor_idx" ON "banking_audit_event" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "banking_audit_created_idx" ON "banking_audit_event" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_reference_uq" ON "customer" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_portal_user_uq" ON "customer" USING btree ("portal_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_request_key_uq" ON "customer" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "customer_status_idx" ON "customer" USING btree ("status");--> statement-breakpoint
CREATE INDEX "customer_collector_idx" ON "customer" USING btree ("assigned_collector_id");--> statement-breakpoint
CREATE INDEX "customer_area_idx" ON "customer" USING btree ("area");--> statement-breakpoint
CREATE INDEX "customer_name_idx" ON "customer" USING btree (lower("full_name"));--> statement-breakpoint
CREATE INDEX "customer_created_idx" ON "customer" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "customer_kyc_status_idx" ON "customer_kyc" USING btree ("status");