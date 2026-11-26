// Turns an uploaded signature picture into the small transparent PNG that is stored
// in secure/signature. The admin's adjustments (size, position, rotation, background
// clean-up) are baked into the picture, so the printed page only has to draw the image
// into the signature slot and nothing in the database or the rules has to change.
import { SIGN_PAD, STANDARD_TEMPLATE } from "../templates/standard";

export const SLOT = STANDARD_TEMPLATE.pages.bl.signature; // { x, y, w, h } in page pixels
export const STAMP_SLOT = STANDARD_TEMPLATE.pages.bl.approval;
// A picture is made for its slot plus SIGN_PAD on every side (see templates/standard.js), so the
// signature and the stamp can be moved over each other.
export const PAD = SIGN_PAD;
export const MAX_CHARS = 120000; // limit enforced by firestore.rules on secure/signature
export const DEFAULTS = { zoom: 1, dx: 0, dy: 0, rotate: 0, clean: 0 };

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Where and how large the picture is drawn on an out-width x out-height canvas.
// zoom 1 = the whole picture just fits the slot (fitW x fitH, centred on the canvas; the
// canvas itself is bigger than the slot); dx / dy are fractions of the slot (0.5 moves it half
// a slot to the right / down); rotate is in degrees.
export function layoutFor(natW, natH, opts, outW, outH, fitW = outW, fitH = outH) {
  const o = { ...DEFAULTS, ...opts };
  const fit = Math.min(fitW / natW, fitH / natH);
  const scale = fit * clamp(o.zoom, 0.05, 6);
  return {
    cx: outW / 2 + clamp(o.dx, -1, 1) * fitW,
    cy: outH / 2 + clamp(o.dy, -1, 1) * fitH,
    w: natW * scale,
    h: natH * scale,
    angle: (clamp(o.rotate, -180, 180) * Math.PI) / 180,
  };
}

// Makes the paper white of a scan transparent. strength 0 leaves the picture alone,
// 100 removes everything lighter than a mid-grey; the edge is soft so pen strokes
// keep their anti-aliasing. Works in place on RGBA pixel data.
export function cleanBackground(data, strength) {
  const s = clamp(strength, 0, 100);
  if (s === 0) return data;
  const cutoff = 252 - s * 1.2; // fully transparent from here up
  const keep = cutoff - 45; // fully opaque from here down
  for (let i = 0; i < data.length; i += 4) {
    const lum = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    let a = 1;
    if (lum >= cutoff) a = 0;
    else if (lum > keep) a = (cutoff - lum) / (cutoff - keep);
    data[i + 3] = Math.round(data[i + 3] * a);
  }
  return data;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This file could not be read as an image."));
    img.src = src;
  });
}

// Reads an uploaded file as a drawable source, at most maxSide px on the long edge
// (keeps the sliders fast, a signature never needs more).
export async function loadSource(file, maxSide = 1400) {
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error("Please choose a JPG, PNG or WebP image.");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Draws the adjusted picture on a transparent canvas: the slot plus its padding on every side.
// `source` is anything drawImage accepts that has width / height (a canvas or image).
export function renderSignature(source, opts, pxPerUnit = 3, slot = SLOT) {
  const fitW = slot.w * pxPerUnit;
  const fitH = slot.h * pxPerUnit;
  const outW = Math.round(fitW * (1 + 2 * PAD));
  const outH = Math.round(fitH * (1 + 2 * PAD));
  const natW = source.naturalWidth || source.width;
  const natH = source.naturalHeight || source.height;
  const L = layoutFor(natW, natH, opts, outW, outH, fitW, fitH);
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.translate(L.cx, L.cy);
  ctx.rotate(L.angle);
  ctx.drawImage(source, -L.w / 2, -L.h / 2, L.w, L.h);
  ctx.restore();
  const strength = opts && opts.clean ? opts.clean : 0;
  if (strength > 0) {
    const img = ctx.getImageData(0, 0, outW, outH);
    cleanBackground(img.data, strength);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

// The PNG data URL to store (works for the stamp too: pass its slot); steps the resolution down until it fits the 120000-char limit.
export function encodeSignature(source, opts, slot = SLOT) {
  for (const px of [3, 2.5, 2, 1.5, 1]) {
    const url = renderSignature(source, opts, px, slot).toDataURL("image/png");
    if (url.length <= MAX_CHARS) return url;
  }
  throw new Error("This picture is too detailed to store. Use a cleaner, simpler one.");
}
