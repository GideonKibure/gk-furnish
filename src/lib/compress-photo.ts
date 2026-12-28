import { fittedSize } from "@/lib/image-size";
import { drawWatermark, loadWatermarkLogo } from "@/lib/watermark";

const FULL = 1600;
const CARD = 800;
const QUALITY = 0.8;

function draw(bitmap: ImageBitmap, max: number, logo: ImageBitmap | null) {
  const size = fittedSize(bitmap.width, bitmap.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not prepare the photo");
  ctx.drawImage(bitmap, 0, 0, size.width, size.height);
  if (logo) drawWatermark(ctx, size.width, size.height, logo);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not prepare the photo"))),
      "image/webp",
      QUALITY,
    );
  });
}

/**
 * WebP copies for the shop, with the GK Furnish logo on them, plus a clean full-size copy kept in
 * storage without the logo. The file on the admin's device is left untouched.
 */
export async function compressProductPhoto(file: File) {
  const [bitmap, logo] = await Promise.all([createImageBitmap(file), loadWatermarkLogo()]);
  try {
    const [full, card, clean] = await Promise.all([draw(bitmap, FULL, logo), draw(bitmap, CARD, logo), draw(bitmap, FULL, null)]);
    return { full, card, clean };
  } finally {
    bitmap.close();
  }
}

/** Page images (hero, categories, gallery): a WebP up to 1600px with the logo, and a clean copy. */
export async function compressSitePhoto(file: File) {
  const [bitmap, logo] = await Promise.all([createImageBitmap(file), loadWatermarkLogo()]);
  try {
    const [marked, clean] = await Promise.all([draw(bitmap, FULL, logo), draw(bitmap, FULL, null)]);
    return { marked, clean };
  } finally {
    bitmap.close();
  }
}
