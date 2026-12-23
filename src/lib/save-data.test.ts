import assert from "node:assert/strict";
import test from "node:test";
import { cardSrcSet, cardVariantUrl, isResizable, resizedUrl, responsiveImage } from "./image-size.ts";
import { fastConnection, saveDataChoice } from "./save-data.ts";

test("save data stays off unless the customer or the browser asks for it", () => {
  assert.equal(saveDataChoice(null, undefined), false);
  assert.equal(saveDataChoice(null, false), false);
  assert.equal(saveDataChoice(null, true), true);
  assert.equal(saveDataChoice("1", false), true);
  assert.equal(saveDataChoice("0", true), false);
});

test("a stored WebP offers the 800px sibling and the full file", () => {
  const full = "https://cdn.example/product-images/chair.webp";
  assert.equal(cardVariantUrl(full), "https://cdn.example/product-images/chair-w800.webp");
  assert.equal(cardSrcSet(full), `${cardVariantUrl(full)} 800w, ${full} 1600w`);
  assert.equal(cardSrcSet("https://cdn.example/other/chair.jpg"), null);
  assert.equal(cardSrcSet(cardVariantUrl(full)), null);
});

test("videos start by themselves only on a fast connection", () => {
  assert.equal(fastConnection("4g", false), true);
  assert.equal(fastConnection("3g", true), false);
  assert.equal(fastConnection("slow-2g", true), false);
  assert.equal(fastConnection(undefined, true), true);
  assert.equal(fastConnection(undefined, false), false);
});

test("uploaded photos are served resized; bundled images are left alone", () => {
  const up = "https://x.supabase.co/storage/v1/object/public/product-images/site/hero.jpeg";
  assert.equal(isResizable(up), true);
  assert.equal(isResizable("/assets/hero-study-abc.webp"), false);
  assert.equal(isResizable(`${up.replace(".jpeg", ".mp4")}`), false);
  assert.equal(
    resizedUrl(`${up}?t=1`, 400),
    "https://x.supabase.co/storage/v1/render/image/public/product-images/site/hero.jpeg?width=400&quality=70",
  );
  const img = responsiveImage(up, "100vw");
  assert.equal(img.src, resizedUrl(up, 800));
  assert.match(img.srcSet ?? "", /width=400&quality=70 400w, .*width=800&quality=70 800w, .*width=1200&quality=70 1200w$/);
  assert.deepEqual(responsiveImage("/assets/a.webp", "100vw"), { src: "/assets/a.webp" });
});
