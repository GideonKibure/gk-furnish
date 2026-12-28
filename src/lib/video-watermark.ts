import { loadWatermarkLogo, videoOutputSize, WATERMARK_OPACITY, watermarkArgs, watermarkBox } from "@/lib/watermark";

/** Served from this site (see public/vendor/ffmpeg-0.12.15/README.md). */
const FFMPEG_WRAPPER = "/vendor/ffmpeg-0.12.15/index.js";
/** ~31 MB, fetched only when an admin adds a product video. */
const FFMPEG_CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

type FFmpegLike = {
  load(config: { coreURL: string; wasmURL: string }): Promise<boolean>;
  on(event: "progress", cb: (e: { progress: number }) => void): void;
  writeFile(path: string, data: Uint8Array): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array | string>;
  exec(args: string[]): Promise<number>;
  terminate(): void;
};

function videoDimensions(file: File) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url);
      if (!video.videoWidth || !video.videoHeight) reject(new Error("Could not read the video size"));
      else resolve({ width: video.videoWidth, height: video.videoHeight });
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This video could not be opened. Use an MP4 or WebM file."));
    };
    video.src = url;
  });
}

/** The logo at its final size, with the watermark's transparency already applied. */
async function logoPng(width: number, height: number) {
  const logo = await loadWatermarkLogo();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not prepare the logo");
  ctx.globalAlpha = WATERMARK_OPACITY;
  ctx.drawImage(logo, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not prepare the logo");
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Re-encode a product video with the GK Furnish logo burned in, in the admin's browser.
 * Returns an MP4. `onProgress` receives 0–1.
 */
export async function watermarkVideo(file: File, onProgress?: (ratio: number) => void): Promise<File> {
  const source = await videoDimensions(file);
  const size = videoOutputSize(source.width, source.height);
  const logo = await loadWatermarkLogo();
  const box = watermarkBox(size.width, size.height, logo.width, logo.height);

  const { FFmpeg } = (await import(/* @vite-ignore */ FFMPEG_WRAPPER)) as { FFmpeg: new () => FFmpegLike };
  const ffmpeg = new FFmpeg();
  try {
    if (onProgress) ffmpeg.on("progress", ({ progress }) => onProgress(Math.min(1, Math.max(0, progress))));
    await ffmpeg.load({ coreURL: `${FFMPEG_CORE}/ffmpeg-core.js`, wasmURL: `${FFMPEG_CORE}/ffmpeg-core.wasm` });
    const input = file.type === "video/webm" ? "in.webm" : "in.mp4";
    await ffmpeg.writeFile(input, new Uint8Array(await file.arrayBuffer()));
    await ffmpeg.writeFile("logo.png", await logoPng(box.width, box.height));
    const code = await ffmpeg.exec(watermarkArgs(input, size, box));
    if (code !== 0) throw new Error("The video could not be processed. Try a shorter MP4.");
    const out = await ffmpeg.readFile("out.mp4");
    if (typeof out === "string" || !out.length) throw new Error("The video could not be processed.");
    const name = file.name.replace(/\.[^.]+$/, "") + ".mp4";
    return new File([new Uint8Array(out)], name, { type: "video/mp4" });
  } finally {
    ffmpeg.terminate();
  }
}
