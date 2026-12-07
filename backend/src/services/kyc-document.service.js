import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../config/db.js";
import { AppError } from "../libs/api-response.js";
import { customer, customerKyc, kycDocument } from "../models/banking.schema.js";
import { recordBankingEvent } from "./banking-audit.service.js";
import { getDocument, putDocument } from "./document-storage.service.js";

/**
 * KYC images captured by Bank Officers: Ghana Card (front and back) and a
 * passport photograph. Only staff who handle KYC (Bank Officers and
 * Administrators) can list or view them; every view is audited. Images are
 * never included in list responses, logs or exports.
 */
export const DOCUMENT_KINDS = Object.freeze(["id_front", "id_back", "passport_photo"]);
export const DOCUMENT_TYPES = Object.freeze(["image/jpeg", "image/png", "image/webp"]);
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

const notFound = () => new AppError(404, "NOT_FOUND", "The requested document was not found.");

/** The file content must match its declared type (not just the header). */
function matchesSignature(buffer, contentType) {
  if (contentType === "image/jpeg") return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (contentType === "image/png") return buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "image/webp") return buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP";
  return false;
}

export const documentParams = z.object({ id: z.uuid(), kind: z.enum(DOCUMENT_KINDS) }).strict();
export const documentIdParams = z.object({ id: z.uuid(), documentId: z.uuid() }).strict();

const columns = {
  id: kycDocument.id,
  kind: kycDocument.kind,
  contentType: kycDocument.contentType,
  bytes: kycDocument.bytes,
  width: kycDocument.width,
  height: kycDocument.height,
  uploadedAt: kycDocument.uploadedAt,
  uploadedByName: sql`(select name from "user" where "user".id = "kyc_document"."uploaded_by")`.mapWith(String),
};

/** Current (not superseded) documents for a customer. */
export function currentDocuments(customerId, executor = db) {
  return executor
    .select(columns)
    .from(kycDocument)
    .where(and(eq(kycDocument.customerId, customerId), isNull(kycDocument.supersededAt)))
    .orderBy(asc(kycDocument.kind));
}

export const hasAllDocuments = (docs) => DOCUMENT_KINDS.every((kind) => docs.some((d) => d.kind === kind));

export async function uploadKycDocument({ customerId, kind, body, contentType }, context) {
  const type = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  if (!DOCUMENT_TYPES.includes(type)) throw new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Upload a JPEG, PNG or WebP image.");
  if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { file: "Choose an image to upload." });
  if (body.length > MAX_DOCUMENT_BYTES) throw new AppError(413, "PAYLOAD_TOO_LARGE", "Images must be 5 MB or smaller.");
  if (!matchesSignature(body, type)) throw new AppError(400, "VALIDATION_ERROR", "The request is invalid.", { file: "The file is not a valid image." });

  const [target] = await db
    .select({ status: customer.status, kycStatus: customerKyc.status })
    .from(customer)
    .leftJoin(customerKyc, eq(customerKyc.customerId, customer.id))
    .where(eq(customer.id, customerId))
    .limit(1);
  if (!target) throw new AppError(404, "NOT_FOUND", "The requested customer was not found.");
  if (target.status === "archived") throw new AppError(409, "CUSTOMER_ARCHIVED", "Archived customers cannot be changed.");
  if (target.kycStatus === "verified") throw new AppError(409, "KYC_ALREADY_VERIFIED", "Verified KYC records cannot be changed.");

  // Stored first under a unique key; the database row only points at it.
  const storageKey = `nkb-kyc/${customerId}/${kind}-${randomUUID()}`;
  const { width, height } = await putDocument(storageKey, body, type);

  const id = await db.transaction(async (tx) => {
    const [kyc] = await tx.select({ status: customerKyc.status }).from(customerKyc).where(eq(customerKyc.customerId, customerId)).for("update").limit(1);
    if (kyc.status === "verified") throw new AppError(409, "KYC_ALREADY_VERIFIED", "Verified KYC records cannot be changed.");
    await tx
      .update(kycDocument)
      .set({ supersededAt: new Date() })
      .where(and(eq(kycDocument.customerId, customerId), eq(kycDocument.kind, kind), isNull(kycDocument.supersededAt)));
    const [row] = await tx
      .insert(kycDocument)
      .values({ customerId, kind, storageKey, contentType: type, bytes: body.length, width, height, uploadedBy: context.actor.id })
      .returning({ id: kycDocument.id });
    await recordBankingEvent(tx, {
      actor: context.actor,
      correlationId: context.requestId,
      action: "kyc.document_upload",
      entityType: "customer",
      entityId: customerId,
      metadata: { kind, bytes: body.length, contentType: type },
    });
    return row.id;
  });
  const [document] = await db.select(columns).from(kycDocument).where(eq(kycDocument.id, id));
  return { document };
}

export async function listKycDocuments(customerId) {
  // A malformed id cannot name a customer; checking first keeps Postgres type errors (500) out of the response.
  if (!z.uuid().safeParse(customerId).success) throw new AppError(404, "NOT_FOUND", "The requested customer was not found.");
  const [exists] = await db.select({ id: customer.id }).from(customer).where(eq(customer.id, customerId)).limit(1);
  if (!exists) throw new AppError(404, "NOT_FOUND", "The requested customer was not found.");
  return { documents: await currentDocuments(customerId) };
}

/** Returns the image bytes for an authorised viewer and audits the view. */
export async function readKycDocument(customerId, documentId, context) {
  const [row] = await db
    .select({ storageKey: kycDocument.storageKey, contentType: kycDocument.contentType, kind: kycDocument.kind })
    .from(kycDocument)
    .where(and(eq(kycDocument.id, documentId), eq(kycDocument.customerId, customerId)))
    .limit(1);
  if (!row) throw notFound();
  const file = await getDocument(row.storageKey, row.contentType);
  await recordBankingEvent(null, {
    actor: context.actor,
    correlationId: context.requestId,
    action: "kyc.document_view",
    entityType: "customer",
    entityId: customerId,
    metadata: { kind: row.kind },
  });
  return file;
}
