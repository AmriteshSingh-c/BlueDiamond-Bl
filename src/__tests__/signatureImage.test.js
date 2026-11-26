import { DEFAULTS, PAD, SLOT, STAMP_SLOT, cleanBackground, clamp, encodeSignature, layoutFor, MAX_CHARS } from "../utils/signatureImage";

describe("layoutFor (where the picture is drawn)", () => {
  const W = 480;
  const H = 255;

  test("zoom 1, no offset: centred and just fitting the slot", () => {
    const wide = layoutFor(960, 255, DEFAULTS, W, H); // wider than the slot ratio
    expect(wide.cx).toBe(W / 2);
    expect(wide.cy).toBe(H / 2);
    expect(wide.w).toBeCloseTo(W);
    expect(wide.h).toBeCloseTo(127.5);
    const tall = layoutFor(100, 500, DEFAULTS, W, H);
    expect(tall.h).toBeCloseTo(H);
    expect(tall.w).toBeCloseTo(51);
  });

  test("zoom scales the picture; offsets move it by a fraction of the slot", () => {
    const l = layoutFor(480, 255, { zoom: 2, dx: 0.25, dy: -0.1 }, W, H);
    expect(l.w).toBeCloseTo(960);
    expect(l.cx).toBeCloseTo(W / 2 + 0.25 * W);
    expect(l.cy).toBeCloseTo(H / 2 - 0.1 * H);
  });

  test("rotation is converted to radians", () => {
    expect(layoutFor(10, 10, { rotate: 90 }, W, H).angle).toBeCloseTo(Math.PI / 2);
    expect(layoutFor(10, 10, { rotate: -45 }, W, H).angle).toBeCloseTo(-Math.PI / 4);
  });

  test("absurd values are clamped, never producing NaN or a zero-size picture", () => {
    const l = layoutFor(100, 100, { zoom: 0, dx: 50, dy: -50, rotate: 999 }, W, H);
    expect(l.w).toBeGreaterThan(0);
    expect(l.cx).toBe(W / 2 + W);
    expect(l.cy).toBe(H / 2 - H);
    expect(l.angle).toBeCloseTo(Math.PI);
    expect(Number.isFinite(layoutFor(100, 100, { zoom: 1e9 }, W, H).w)).toBe(true);
  });

  test("the slot is the standard B/L signature box", () => {
    expect(SLOT).toEqual(expect.objectContaining({ w: 160, h: 85 }));
  });

  test("on a padded canvas zoom 1 still fits the SLOT (not the whole canvas) and stays centred", () => {
    // canvas = slot + 50% each side (2x); the slot is 240 x 127.5 of it
    const l = layoutFor(480, 255, DEFAULTS, 480, 255, 240, 127.5);
    expect(l.w).toBeCloseTo(240);
    expect(l.h).toBeCloseTo(127.5);
    expect(l.cx).toBe(240);
    expect(l.cy).toBe(127.5);
    // offsets are fractions of the slot, so 1 slot to the right lands on the slot's right edge
    expect(layoutFor(480, 255, { dx: 0.5 }, 480, 255, 240, 127.5).cx).toBeCloseTo(240 + 120);
  });
});

describe("cleanBackground (paper to transparent)", () => {
  const px = (r, g, b, a = 255) => new Uint8ClampedArray([r, g, b, a]);

  test("strength 0 changes nothing", () => {
    const d = px(255, 255, 255);
    cleanBackground(d, 0);
    expect(Array.from(d)).toEqual([255, 255, 255, 255]);
  });

  test("white paper becomes transparent, dark ink stays opaque and keeps its colour", () => {
    const paper = cleanBackground(px(255, 255, 255), 40);
    const ink = cleanBackground(px(10, 20, 120), 40);
    expect(paper[3]).toBe(0);
    expect(Array.from(ink)).toEqual([10, 20, 120, 255]);
  });

  test("mid greys fade smoothly, and more strength removes more", () => {
    const grey = (s) => cleanBackground(px(200, 200, 200), s)[3];
    expect(grey(10)).toBeGreaterThan(0); // still partly kept
    expect(grey(10)).toBeGreaterThanOrEqual(grey(30));
    expect(grey(30)).toBeGreaterThanOrEqual(grey(60));
    expect(grey(100)).toBe(0);
  });

  test("already transparent pixels stay transparent", () => {
    expect(cleanBackground(px(0, 0, 0, 0), 50)[3]).toBe(0);
  });

  test("strength is clamped to 0..100", () => {
    expect(cleanBackground(px(255, 255, 255), 500)[3]).toBe(0);
    expect(cleanBackground(px(255, 255, 255), -5)[3]).toBe(255);
  });
});

describe("helpers", () => {
  test("clamp", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-5, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
  });

  test("encodeSignature steps the resolution down until the data URL fits the stored limit", () => {
    const sizes = [];
    const orig = document.createElement.bind(document);
    jest.spyOn(document, "createElement").mockImplementation((tag) => {
      if (tag !== "canvas") return orig(tag);
      const c = { width: 0, height: 0 };
      c.getContext = () => ({ save() {}, translate() {}, rotate() {}, drawImage() {}, restore() {}, getImageData() { return { data: new Uint8ClampedArray(4) }; }, putImageData() {} });
      c.toDataURL = () => {
        sizes.push(c.width);
        return "x".repeat(c.width * 300); // bigger canvas => bigger string
      };
      return c;
    });
    const url = encodeSignature({ width: 100, height: 50 }, DEFAULTS);
    expect(url.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(sizes.length).toBeGreaterThan(1);
    expect(sizes[0]).toBeGreaterThan(sizes[sizes.length - 1]);
    document.createElement.mockRestore();
  });

  test("encodeSignature gives up with a clear message when even the smallest is too big", () => {
    const orig = document.createElement.bind(document);
    jest.spyOn(document, "createElement").mockImplementation((tag) => {
      if (tag !== "canvas") return orig(tag);
      return { getContext: () => ({ save() {}, translate() {}, rotate() {}, drawImage() {}, restore() {} }), toDataURL: () => "x".repeat(MAX_CHARS + 1) };
    });
    expect(() => encodeSignature({ width: 10, height: 10 }, DEFAULTS)).toThrow(/too detailed/);
    document.createElement.mockRestore();
  });
});

describe("slots and padding", () => {
  test("pictures are made for the slot plus 50% on every side, for the signature and the stamp", () => {
    expect(PAD).toBe(0.5);
    expect(STAMP_SLOT).toEqual(expect.objectContaining({ w: 150, h: 40 }));
  });

  test("renderSignature sizes the canvas to the padded slot (signature and stamp alike)", () => {
    const made = [];
    const orig = document.createElement.bind(document);
    jest.spyOn(document, "createElement").mockImplementation((tag) => {
      if (tag !== "canvas") return orig(tag);
      const c = { width: 0, height: 0, getContext: () => ({ save() {}, translate() {}, rotate() {}, drawImage() {}, restore() {} }) };
      made.push(c);
      return c;
    });
    const { renderSignature } = require("../utils/signatureImage");
    renderSignature({ width: 10, height: 10 }, DEFAULTS, 2);
    renderSignature({ width: 10, height: 10 }, DEFAULTS, 2, STAMP_SLOT);
    expect([made[0].width, made[0].height]).toEqual([640, 340]); // (160 x 85) x 2 px x 2
    expect([made[1].width, made[1].height]).toEqual([600, 160]); // (150 x 40) x 2 px x 2
    document.createElement.mockRestore();
  });
});
