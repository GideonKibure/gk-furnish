/**
 * GK Furnish logo watermark for photos and videos shown on the shop. The logo sits in the
 * bottom-right corner, semi-transparent, sized from the picture so it reads the same on a
 * 400px card and a 1600px product photo.
 */

export const WATERMARK_LOGO_URL = "/brand/gk-furnish-logo-240.webp";
/** Logo width as a share of the picture's shorter side. */
export const WATERMARK_SCALE = 0.16;
export const WATERMARK_OPACITY = 0.55;
const MIN_LOGO_WIDTH = 40;
const MARGIN_SCALE = 0.035;

export type WatermarkBox = { x: number; y: number; width: number; height: number };

/**
 * Where the logo goes on a `width` × `height` picture, for a logo of `logoWidth` × `logoHeight`.
 * It sits at the bottom-right of the centred square, so it stays whole when the shop crops a
 * photo to a square card. On a square photo that is the corner.
 */
export function watermarkBox(width: number, height: number, logoWidth: number, logoHeight: number): WatermarkBox {
  const shorter = Math.max(1, Math.min(width, height));
  const w = Math.round(Math.min(width * 0.5, Math.max(MIN_LOGO_WIDTH, shorter * WATERMARK_SCALE)));
  const h = Math.round((w * logoHeight) / Math.max(1, logoWidth));
  const margin = Math.round(shorter * MARGIN_SCALE);
  const right = (width + shorter) / 2;
  const bottom = (height + shorter) / 2;
  return { x: Math.max(0, Math.round(right - w - margin)), y: Math.max(0, Math.round(bottom - h - margin)), width: w, height: h };
}

/** Product videos play in cards and on the product page: 1280px is plenty and encodes much faster. */
const MAX_VIDEO_SIDE = 1280;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Output size for a `width` × `height` video: within 1280px, never enlarged, even sides for H.264. */
export function videoOutputSize(width: number, height: number) {
  const scale = Math.min(1, MAX_VIDEO_SIDE / Math.max(width, height, 1));
  return { width: even(width * scale), height: even(height * scale) };
}

/** ffmpeg arguments that scale the video and lay `logo.png` over its bottom-right corner. */
export function watermarkArgs(input: string, size: { width: number; height: number }, logo: { x: number; y: number }) {
  return [
    "-i", input,
    "-i", "logo.png",
    "-filter_complex", `[0:v]scale=${size.width}:${size.height}[v];[v][1:v]overlay=${logo.x}:${logo.y}`,
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "27", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "96k",
    "-movflags", "+faststart",
    "out.mp4",
  ];
}

let logoPromise: Promise<ImageBitmap> | null = null;

/** The logo, fetched once per page. Same-origin, so canvases using it can still be exported. */
export function loadWatermarkLogo(): Promise<ImageBitmap> {
  logoPromise ??= fetch(WATERMARK_LOGO_URL)
    .then((r) => {
      if (!r.ok) throw new Error("Could not load the logo for the watermark");
      return r.blob();
    })
    .then((blob) => createImageBitmap(blob))
    .catch((err) => {
      logoPromise = null;
      throw err;
    });
  return logoPromise;
}

/** Draw the logo onto a canvas that already holds the picture. */
export function drawWatermark(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  logo: ImageBitmap,
) {
  const box = watermarkBox(width, height, logo.width, logo.height);
  ctx.save();
  ctx.globalAlpha = WATERMARK_OPACITY;
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = Math.max(2, Math.round(box.width * 0.04));
  ctx.drawImage(logo, box.x, box.y, box.width, box.height);
  ctx.restore();
}
