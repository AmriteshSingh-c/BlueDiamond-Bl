import { lineMasks } from "./cellDetect";

const A4_RATIO = 29.7 / 21;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This file could not be read as an image."));
    img.src = src;
  });
}

// Resizes and re-encodes an uploaded scan as a JPEG data URL small enough to be
// stored inside a Firestore document (hard limit 1 MiB per document, shared by
// both pages of a layout), lowering quality and then size until it fits.
export async function compressImage(file, { maxWidth = 1240, maxChars = 400000 } = {}) {
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type)) {
    throw new Error("Please choose a JPG, PNG or WebP image.");
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const ratio = img.naturalHeight / img.naturalWidth;
    let width = Math.min(maxWidth, img.naturalWidth);
    let quality = 0.85;
    for (let attempt = 0; attempt < 20; attempt++) {
      const height = Math.round(width * ratio);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if (dataUrl.length <= maxChars) {
        return { dataUrl, width, height, notA4: Math.abs(ratio - A4_RATIO) > 0.03 };
      }
      if (quality > 0.5) quality -= 0.1;
      else {
        width = Math.round(width * 0.85);
        quality = 0.75;
      }
      if (width < 600) break;
    }
    throw new Error("This image is too detailed to store. Try a smaller or simpler scan.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Grey-scale line masks for a page image (null when the browser cannot decode it).
export async function loadLineMasks(src, width = 1240) {
  try {
    const img = await loadImage(src);
    const w = Math.min(width, img.naturalWidth);
    const h = Math.round(w * (img.naturalHeight / img.naturalWidth));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = (data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000;
    }
    return lineMasks(gray, w, h);
  } catch (e) {
    return null;
  }
}
