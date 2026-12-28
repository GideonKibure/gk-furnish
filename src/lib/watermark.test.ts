import assert from "node:assert/strict";
import test from "node:test";
import { videoOutputSize, watermarkArgs, watermarkBox } from "./watermark.ts";

const LOGO = { w: 215, h: 240 };

test("the logo sits in the bottom-right corner, inside the picture", () => {
  for (const [w, h] of [
    [1600, 1200],
    [800, 800],
    [1080, 1920],
    [400, 300],
  ] as const) {
    const box = watermarkBox(w, h, LOGO.w, LOGO.h);
    assert.ok(box.x > w / 2 && box.y > h / 2, `${w}x${h}: not in the bottom-right`);
    assert.ok(box.x + box.width <= w && box.y + box.height <= h, `${w}x${h}: outside the picture`);
  }
});

test("the logo stays whole when a photo is cropped to a centred square card", () => {
  for (const [w, h] of [
    [668, 800],
    [1080, 1920],
    [1600, 1000],
    [800, 800],
  ] as const) {
    const box = watermarkBox(w, h, LOGO.w, LOGO.h);
    const side = Math.min(w, h);
    const left = (w - side) / 2;
    const top = (h - side) / 2;
    assert.ok(box.x >= left && box.x + box.width <= left + side, `${w}x${h}: cut off at the sides`);
    assert.ok(box.y >= top && box.y + box.height <= top + side, `${w}x${h}: cut off at top or bottom`);
  }
  assert.deepEqual(watermarkBox(800, 800, LOGO.w, LOGO.h), { x: 644, y: 629, width: 128, height: 143 });
});

test("the logo scales with the picture and keeps its shape", () => {
  const big = watermarkBox(1600, 1200, LOGO.w, LOGO.h);
  const small = watermarkBox(800, 600, LOGO.w, LOGO.h);
  assert.equal(big.width, 192);
  assert.equal(small.width, 96);
  assert.ok(Math.abs(big.height / big.width - LOGO.h / LOGO.w) < 0.01);
});

test("tiny pictures still get a readable logo, never more than half the width", () => {
  assert.equal(watermarkBox(200, 150, LOGO.w, LOGO.h).width, 40);
  assert.ok(watermarkBox(60, 60, LOGO.w, LOGO.h).width <= 30);
});

test("videos are scaled within 1280px with even sides, and the logo is overlaid at its box", () => {
  assert.deepEqual(videoOutputSize(1920, 1080), { width: 1280, height: 720 });
  assert.deepEqual(videoOutputSize(1080, 1920), { width: 720, height: 1280 });
  assert.deepEqual(videoOutputSize(641, 359), { width: 642, height: 360 });
  const args = watermarkArgs("in.mp4", { width: 1280, height: 720 }, { x: 1130, y: 580 });
  assert.ok(args.includes("[0:v]scale=1280:720[v];[v][1:v]overlay=1130:580"));
  assert.equal(args.at(-1), "out.mp4");
});
