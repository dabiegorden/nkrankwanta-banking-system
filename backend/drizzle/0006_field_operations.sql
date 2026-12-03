CREATE SEQUENCE "public"."field_assignment_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."collector_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."bank_transaction_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE SEQUENCE "public"."field_visit_reference_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "bank_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('TXN-' || lpad(nextval('bank_transaction_reference_seq')::text, 8, '0')) NOT NULL,
	"customer_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"type" text NOT NULL,
	"direction" text NOT NULL,
	"amount_pesewas" bigint NOT NULL,
	"currency" text DEFAULT 'GHS' NOT NULL,
	"channel" text NOT NULL,
	"collection_method" text,
	"collected_at" timestamp with time zone,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'pending_verification' NOT NULL,
	"initiated_by" text NOT NULL,
	"collector_id" text,
	"assignment_id" uuid,
	"visit_id" uuid,
	"notes" text DEFAULT '' NOT NULL,
	"client_submission_id" text,
	"request_fingerprint" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_transaction_type_check" CHECK ("bank_transaction"."type" in ('field_collection', 'deposit', 'withdrawal', 'loan_repayment', 'loan_disbursement', 'adjustment', 'reversal')),
	CONSTRAINT "bank_transaction_direction_check" CHECK ("bank_transaction"."direction" in ('credit', 'debit')),
	CONSTRAINT "bank_transaction_amount_check" CHECK ("bank_transaction"."amount_pesewas" > 0),
	CONSTRAINT "bank_transaction_currency_check" CHECK ("bank_transaction"."currency" = 'GHS'),
	CONSTRAINT "bank_transaction_channel_check" CHECK ("bank_transaction"."channel" in ('field', 'branch', 'system')),
	CONSTRAINT "bank_transaction_method_check" CHECK ("bank_transaction"."collection_method" is null or "bank_transaction"."collection_method" in ('cash', 'mobile_money')),
	CONSTRAINT "bank_transaction_status_check" CHECK ("bank_transaction"."status" in ('pending_verification', 'approved', 'rejected', 'reversed')),
	CONSTRAINT "bank_transaction_maker_checker" CHECK ("bank_transaction"."reviewed_by" is null or "bank_transaction"."reviewed_by" <> "bank_transaction"."initiated_by"),
	CONSTRAINT "bank_transaction_field_check" CHECK ("bank_transaction"."channel" <> 'field' or ("bank_transaction"."collector_id" is not null and "bank_transaction"."client_submission_id" is not null and "bank_transaction"."collection_method" is not null and "bank_transaction"."collected_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "collector_profile" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('COL-' || lpad(nextval('collector_reference_seq')::text, 4, '0')) NOT NULL,
	"user_id" text NOT NULL,
	"operating_area" text,
	"notes" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "field_assignment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('ASG-' || lpad(nextval('field_assignment_reference_seq')::text, 6, '0')) NOT NULL,
	"collector_id" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"account_id" uuid,
	"purpose" text NOT NULL,
	"expected_amount_pesewas" bigint,
	"scheduled_for" date NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'assigned' NOT NULL,
	"assigned_by" text NOT NULL,
	"started_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_decision" text,
	"review_notes" text,
	"cancelled_by" text,
	"cancelled_at" timestamp with time zone,
	"cancellation_reason" text,
	"request_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "field_assignment_purpose_check" CHECK ("field_assignment"."purpose" in ('deposit_collection', 'loan_repayment', 'kyc_follow_up', 'account_follow_up')),
	CONSTRAINT "field_assignment_priority_check" CHECK ("field_assignment"."priority" in ('low', 'normal', 'high', 'urgent')),
	CONSTRAINT "field_assignment_status_check" CHECK ("field_assignment"."status" in ('assigned', 'in_progress', 'submitted', 'completed', 'cancelled')),
	CONSTRAINT "field_assignment_amount_check" CHECK ("field_assignment"."expected_amount_pesewas" is null or ("field_assignment"."expected_amount_pesewas" > 0 and "field_assignment"."expected_amount_pesewas" <= 10000000)),
	CONSTRAINT "field_assignment_review_check" CHECK ("field_assignment"."review_decision" is null or "field_assignment"."review_decision" in ('completed', 'returned')),
	CONSTRAINT "field_assignment_cancel_check" CHECK (("field_assignment"."status" = 'cancelled') = ("field_assignment"."cancelled_at" is not null and "field_assignment"."cancellation_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "field_visit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text DEFAULT ('VIS-' || lpad(nextval('field_visit_reference_seq')::text, 6, '0')) NOT NULL,
	"assignment_id" uuid,
	"collector_id" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"outcome" text NOT NULL,
	"visited_at" timestamp with time zone NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"follow_up_on" date,
	"location_description" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"review_decision" text,
	"review_notes" text,
	"client_submission_id" text,
	"request_fingerprint" text,
	CONSTRAINT "field_visit_purpose_check" CHECK ("field_visit"."purpose" in ('deposit_collection', 'loan_repayment', 'kyc_follow_up', 'account_follow_up')),
	CONSTRAINT "field_visit_outcome_check" CHECK ("field_visit"."outcome" in ('customer_visited', 'collection_received', 'customer_unavailable', 'follow_up_required', 'no_collection', 'unable_to_complete')),
	CONSTRAINT "field_visit_review_check" CHECK ("field_visit"."review_decision" is null or "field_visit"."review_decision" in ('completed', 'returned'))
);
--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_account_id_bank_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_initiated_by_user_id_fk" FOREIGN KEY ("initiated_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_collector_id_user_id_fk" FOREIGN KEY ("collector_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_assignment_id_field_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."field_assignment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_visit_id_field_visit_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."field_visit"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_transaction" ADD CONSTRAINT "bank_transaction_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collector_profile" ADD CONSTRAINT "collector_profile_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collector_profile" ADD CONSTRAINT "collector_profile_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_collector_id_user_id_fk" FOREIGN KEY ("collector_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_account_id_bank_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."bank_account"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_assigned_by_user_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_assignment" ADD CONSTRAINT "field_assignment_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_visit" ADD CONSTRAINT "field_visit_assignment_id_field_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."field_assignment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_visit" ADD CONSTRAINT "field_visit_collector_id_user_id_fk" FOREIGN KEY ("collector_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_visit" ADD CONSTRAINT "field_visit_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_visit" ADD CONSTRAINT "field_visit_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_reference_uq" ON "bank_transaction" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transaction_submission_uq" ON "bank_transaction" USING btree ("initiated_by","client_submission_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_account_idx" ON "bank_transaction" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_customer_idx" ON "bank_transaction" USING btree ("customer_id","submitted_at");--> statement-breakpoint
CREATE INDEX "bank_transaction_collector_idx" ON "bank_transaction" USING btree ("collector_id","submitted_at");--> statement-breakpoint
CREATE INDEX "bank_transaction_assignment_idx" ON "bank_transaction" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "bank_transaction_status_idx" ON "bank_transaction" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bank_transaction_submitted_idx" ON "bank_transaction" USING btree ("submitted_at");--> statement-breakpoint
CREATE UNIQUE INDEX "collector_profile_reference_uq" ON "collector_profile" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "collector_profile_user_uq" ON "collector_profile" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "field_assignment_reference_uq" ON "field_assignment" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "field_assignment_request_key_uq" ON "field_assignment" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "field_assignment_collector_status_idx" ON "field_assignment" USING btree ("collector_id","status");--> statement-breakpoint
CREATE INDEX "field_assignment_customer_idx" ON "field_assignment" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "field_assignment_scheduled_idx" ON "field_assignment" USING btree ("scheduled_for");--> statement-breakpoint
CREATE INDEX "field_assignment_status_idx" ON "field_assignment" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "field_visit_reference_uq" ON "field_visit" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "field_visit_submission_uq" ON "field_visit" USING btree ("collector_id","client_submission_id");--> statement-breakpoint
CREATE INDEX "field_visit_assignment_idx" ON "field_visit" USING btree ("assignment_id");--> statement-breakpoint
CREATE INDEX "field_visit_collector_idx" ON "field_visit" USING btree ("collector_id","recorded_at");--> statement-breakpoint
CREATE INDEX "field_visit_customer_idx" ON "field_visit" USING btree ("customer_id");