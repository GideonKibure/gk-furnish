import { supabase } from "@/integrations/supabase/client";
import { UPLOAD_CACHE_SECONDS } from "@/lib/image-size";

type SignedPhoto = {
  full: { path: string; token: string };
  card: { path: string; token: string };
  clean: { path: string; token: string };
  publicUrl: string;
};

/**
 * Compress a product photo, add the GK Furnish logo to the shop copies, and upload them with a
 * clean copy beside them. Returns the public URL of the full-size marked photo.
 */
export async function uploadProductPhoto(file: File, sign: () => Promise<SignedPhoto>) {
  const { compressProductPhoto } = await import("@/lib/compress-photo");
  const compressed = await compressProductPhoto(file);
  const signed = await sign();
  const bucket = supabase.storage.from("product-images");
  const options = { contentType: "image/webp", cacheControl: UPLOAD_CACHE_SECONDS };
  const results = await Promise.all([
    bucket.uploadToSignedUrl(signed.full.path, signed.full.token, compressed.full, options),
    bucket.uploadToSignedUrl(signed.card.path, signed.card.token, compressed.card, options),
    bucket.uploadToSignedUrl(signed.clean.path, signed.clean.token, compressed.clean, options),
  ]);
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message || "Photo upload failed");
  return signed.publicUrl;
}
