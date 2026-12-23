/** Fit a photo inside a square of `max` pixels without enlarging it. */
export function fittedSize(width: number, height: number, max: number) {
  const longest = Math.max(width, height, 1);
  const scale = Math.min(1, max / longest);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** Grid URL for a WebP we stored beside the full photo. Other files stay as they are. */
export function cardVariantUrl(url: string) {
  if (!url.includes("/product-images/")) return url;
  if (/-w800\.webp(?:\?|#|$)/.test(url)) return url;
  if (!/\.webp(?:\?|#|$)/.test(url)) return url;
  return url.replace(/\.webp(?=\?|#|$)/, "-w800.webp");
}

/** 800px sibling plus the full file, when that sibling is a real stored photo. */
export function cardSrcSet(url: string) {
  const small = cardVariantUrl(url);
  if (small === url) return null;
  return `${small} 800w, ${url} 1600w`;
}

const PUBLIC_OBJECT = "/storage/v1/object/public/";
const RENDER_IMAGE = "/storage/v1/render/image/public/";
const RESIZE_WIDTHS = [400, 800, 1200] as const;

/** Photos in Supabase storage that its image service can resize. Bundled and other images are left alone. */
export function isResizable(url: string | null | undefined): url is string {
  return Boolean(url && url.includes(PUBLIC_OBJECT) && /\.(?:jpe?g|png|webp)(?:[?#]|$)/i.test(url));
}

/** The same photo at `width` pixels wide. Browsers that accept WebP are sent WebP. */
export function resizedUrl(url: string, width: number, quality = 70) {
  if (!isResizable(url)) return url;
  const base = url.split(/[?#]/)[0] ?? url;
  return `${base.replace(PUBLIC_OBJECT, RENDER_IMAGE)}?width=${width}&quality=${quality}`;
}

/**
 * src and srcSet for an admin-uploaded photo, so a phone downloads a small copy instead of the
 * original upload. `sizes` must describe how wide the image is shown.
 */
export function responsiveImage(url: string, sizes: string, defaultWidth = 800) {
  if (!isResizable(url)) return { src: url };
  return {
    src: resizedUrl(url, defaultWidth),
    srcSet: RESIZE_WIDTHS.map((w) => `${resizedUrl(url, w)} ${w}w`).join(", "),
    sizes,
  };
}

/** Uploaded files get random names and never change, so browsers may keep them for a year. */
export const UPLOAD_CACHE_SECONDS = "31536000";

export function securityHeaders(host: string): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "frame-ancestors 'self'",
  };
  if (host === "gkfurnish.co.tz") {
    headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains";
  }
  return headers;
}
