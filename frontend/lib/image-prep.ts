/**
 * Prepares KYC images in the browser before upload (the server re-validates):
 * - Passport photograph: centre-cropped to the standard 35 × 45 mm ratio and
 *   resized to 413 × 531 px (300 dpi).
 * - Ghana Card images: longest side capped at 1600 px.
 * Output is always JPEG, which also strips EXIF metadata such as location.
 */
const PASSPORT = { width: 413, height: 531 }
const MAX_ID_SIDE = 1600
export const ACCEPTED_IMAGE_TYPES = "image/jpeg,image/png,image/webp"

function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Image could not be processed."))), "image/jpeg", 0.88)
  )
}

export async function prepareKycImage(file: File, kind: "id_front" | "id_back" | "passport_photo"): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Choose a JPEG, PNG or WebP photo.")
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("The photo could not be read. Try another image.")
  })
  const canvas = document.createElement("canvas")
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Image processing is not supported in this browser.")

  if (kind === "passport_photo") {
    const ratio = PASSPORT.width / PASSPORT.height
    // Largest centred crop with the passport ratio.
    const cropWidth = Math.min(bitmap.width, bitmap.height * ratio)
    const cropHeight = cropWidth / ratio
    canvas.width = PASSPORT.width
    canvas.height = PASSPORT.height
    context.drawImage(bitmap, (bitmap.width - cropWidth) / 2, (bitmap.height - cropHeight) / 2, cropWidth, cropHeight, 0, 0, PASSPORT.width, PASSPORT.height)
  } else {
    const scale = Math.min(1, MAX_ID_SIDE / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  }
  bitmap.close()
  return toJpeg(canvas)
}
