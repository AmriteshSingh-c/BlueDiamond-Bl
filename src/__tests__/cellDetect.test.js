import { lineMasks, cellAt } from "../utils/cellDetect";

// A 200 x 200 "scan": white paper with a ruled box (20,20)-(180,100) split in two
// by a vertical rule at x=100, plus a short dark smudge that is text, not a rule.
function scan() {
  const w = 200;
  const h = 200;
  const g = new Uint8Array(w * h).fill(255);
  const dot = (x, y) => (g[y * w + x] = 20);
  for (let x = 20; x <= 180; x++) {
    dot(x, 20);
    dot(x, 100);
  }
  for (let y = 20; y <= 100; y++) {
    dot(20, y);
    dot(100, y);
    dot(180, y);
  }
  for (let x = 40; x < 48; x++) dot(x, 50); // a word, far shorter than a rule
  return { g, w, h };
}

describe("cell detection", () => {
  const { g, w, h } = scan();
  const masks = lineMasks(g, w, h, { minRun: 40 });

  test("finds the cell around a point", () => {
    expect(cellAt(masks, 50, 60)).toEqual({ x0: 20, y0: 20, x1: 100, y1: 100 });
    expect(cellAt(masks, 150, 60)).toEqual({ x0: 100, y0: 20, x1: 180, y1: 100 });
  });

  test("text is not mistaken for a ruled line", () => {
    // the smudge at y=50 would split the cell if it counted as a line
    expect(cellAt(masks, 44, 70).y0).toBe(20);
    expect(cellAt(masks, 44, 40).y1).toBe(100);
  });

  test("falls back to the page edge when no line is hit", () => {
    expect(cellAt(masks, 50, 150)).toEqual({ x0: 0, y0: 100, x1: 199, y1: 199 });
  });

  test("points outside the image are clamped, not thrown", () => {
    expect(() => cellAt(masks, -5, 999)).not.toThrow();
  });
});

describe("default thresholds", () => {
  // A scan like the real forms: 1000 x 1500 px, with a short (40px) divider
  // inside a one-line row, and a letter stem of 12px that must not count.
  const w = 1000;
  const h = 1500;
  const g = new Uint8Array(w * h).fill(255);
  const dot = (x, y) => (g[y * w + x] = 10);
  for (let x = 100; x <= 900; x++) {
    dot(x, 400);
    dot(x, 440);
  }
  for (let y = 400; y <= 440; y++) {
    dot(100, y);
    dot(900, y);
    dot(500, y); // short divider between two cells of a one-line row
  }
  for (let y = 410; y < 422; y++) dot(300, y); // a letter stem
  const m = lineMasks(g, w, h);

  test("a short divider in a one-line row still splits the row into two cells", () => {
    expect(cellAt(m, 200, 420)).toMatchObject({ x0: 100, x1: 500, y0: 400, y1: 440 });
    expect(cellAt(m, 700, 420)).toMatchObject({ x0: 500, x1: 900 });
  });

  test("a letter stem does not", () => {
    expect(cellAt(m, 200, 420).x1).toBe(500);
  });
});

