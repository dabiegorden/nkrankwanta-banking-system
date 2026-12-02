import { v2 as cloudinary } from "cloudinary";
import { config } from "../config/env.js";
import { AppError } from "../libs/api-response.js";

/**
 * Private storage for KYC images. Cloudinary assets use the "authenticated"
 * delivery type, so no public URL exists; the API streams each image to
 * authorised staff through a short-lived signed download URL. Tests use an
 * in-memory store and never contact the provider.
 */
const { transport } = config.documents;
const memory = new Map();

if (transport === "cloudinary") {
  cloudinary.config({
    cloud_name: config.documents.cloudName,
    api_key: config.documents.apiKey,
    api_secret: config.documents.apiSecret,
    secure: true,
  });
}

const FORMATS = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const unavailable = () => new AppError(503, "DOCUMENT_STORAGE_UNAVAILABLE", "Document storage is not configured. Contact the system administrator.");

/** Stores one image under a server-chosen, unique key. Returns { width, height }. */
export async function putDocument(key, buffer, contentType) {
  if (transport === "memory") {
    memory.set(key, { buffer, contentType });
    return { width: null, height: null };
  }
  if (transport !== "cloudinary") throw unavailable();
  try {
    const result = await cloudinary.uploader.upload(`data:${contentType};base64,${buffer.toString("base64")}`, {
      resource_type: "image",
      type: "authenticated",
      public_id: key,
      asset_folder: "nkb-kyc",
      overwrite: false,
      allowed_formats: ["jpg", "png", "webp"],
    });
    return { width: result.width ?? null, height: result.height ?? null };
  } catch (error) {
    console.error(`[documents] upload failed: ${error?.http_code ?? error?.name ?? "error"}`);
    throw new AppError(502, "DOCUMENT_UPLOAD_FAILED", "The document could not be stored. Please try again.");
  }
}

/** Reads one image for an already-authorised request. Returns { buffer, contentType }. */
export async function getDocument(key, contentType) {
  if (transport === "memory") {
    const item = memory.get(key);
    if (!item) throw new AppError(404, "NOT_FOUND", "The requested document was not found.");
    return item;
  }
  if (transport !== "cloudinary") throw unavailable();
  const url = cloudinary.utils.private_download_url(key, FORMATS[contentType], {
    resource_type: "image",
    type: "authenticated",
    expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!response?.ok) {
    console.error(`[documents] download failed: ${response?.status ?? "network"}`);
    throw new AppError(502, "DOCUMENT_UNAVAILABLE", "The document could not be retrieved. Please try again.");
  }
  return { buffer: Buffer.from(await response.arrayBuffer()), contentType };
}

/** Removes a stored image (record deleted in error). Never throws; failures are logged. */
export async function deleteDocument(key) {
  if (transport === "memory") return void memory.delete(key);
  if (transport !== "cloudinary") return;
  try {
    await cloudinary.uploader.destroy(key, { resource_type: "image", type: "authenticated", invalidate: true });
  } catch (error) {
    console.error(`[documents] delete failed: ${error?.http_code ?? error?.name ?? "error"}`);
  }
}

/** Test-only helpers (memory transport). */
export const documentStore = { clear: () => memory.clear(), size: () => memory.size };
