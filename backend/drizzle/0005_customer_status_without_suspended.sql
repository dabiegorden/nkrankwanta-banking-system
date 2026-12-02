-- Customer records are no longer suspended (suspension applies to bank and portal accounts).
UPDATE "customer" SET "status" = 'inactive' WHERE "status" = 'suspended';--> statement-breakpoint
ALTER TABLE "customer" DROP CONSTRAINT "customer_status_check";--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_status_check" CHECK ("customer"."status" in ('pending_kyc', 'active', 'inactive', 'archived'));