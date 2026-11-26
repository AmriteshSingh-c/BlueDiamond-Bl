// Finds the printed cell around a point on a scanned form, so the layout
// designer can snap a field to the cell the user clicks in.
//
// Idea: ruled lines are long runs of dark pixels, text is not. We keep only the
// dark runs that are at least `minRun` pixels long (horizontal ones in H,
// vertical ones in V). From a clicked point we walk up/down until we hit a
// horizontal line and left/right until we hit a vertical line; the four stops
// are the borders of the cell. Works on any scan with ruled boxes.

// Ruled boxes are often short vertically (a one-line cell is ~2% of the page
// height) but long horizontally, so the two directions use different minimums.
export function lineMasks(
  gray,
  w,
  h,
  {
    dark = 170,
    minRun,
    minRunH = minRun || Math.max(20, Math.round(w * 0.055)),
    minRunV = minRun || Math.max(14, Math.round(h * 0.021)),
  } = {}
) {
  const H = new Uint8Array(w * h);
  const V = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (gray[y * w + x] < dark) {
        const s = x;
        while (x < w && gray[y * w + x] < dark) x++;
        if (x - s >= minRunH) H.fill(1, y * w + s, y * w + x);
      } else x++;
    }
  }
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (gray[y * w + x] < dark) {
        const s = y;
        while (y < h && gray[y * w + x] < dark) y++;
        if (y - s >= minRunV) for (let k = s; k < y; k++) V[k * w + x] = 1;
      } else y++;
    }
  }
  return { H, V, w, h };
}

// Cell around (x, y), in the same pixel units as the mask. The returned edges
// are the line pixels themselves; the page border is used when no line is hit.
export function cellAt({ H, V, w, h }, x, y) {
  x = Math.min(w - 1, Math.max(0, Math.round(x)));
  y = Math.min(h - 1, Math.max(0, Math.round(y)));
  let t = y;
  while (t > 0 && !H[t * w + x]) t--;
  let b = y;
  while (b < h - 1 && !H[b * w + x]) b++;
  let l = x;
  while (l > 0 && !V[y * w + l]) l--;
  let r = x;
  while (r < w - 1 && !V[y * w + r]) r++;
  return { x0: l, y0: t, x1: r, y1: b };
}
