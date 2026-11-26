// Checks that every value of the standard layout prints inside the printed cell
// it belongs to. pageCells.json holds the cell borders and label positions that
// were MEASURED from the scanned forms (outline_page.jpg and
// "Attached Sheet_page-0001.jpg", in CSS px on a 793.7 x 1122.5 page), so these
// tests fail if a box drifts into a neighbouring cell or over a printed label.
import React from "react";
import { render } from "@testing-library/react";
import cells from "./fixtures/pageCells.json";
import { STANDARD_TEMPLATE, PAGE_W, PAGE_H, resolveTemplate } from "../templates/standard";
import { FIELD_META, PRINTED_FIELDS } from "../templates/fields";
import { PrintPage } from "../components/PagePreview/PagePreview";

const bl = STANDARD_TEMPLATE.pages.bl;
const att = STANDARD_TEMPLATE.pages.attached;

// Where the baseline of the first printed line falls: line-height 1.15 on a
// 10px font puts the baseline about 9.2px below the top of the box.
const BASELINE_OFFSET = 9.2;

describe("standard layout vs the printed form (page 1)", () => {
  test.each(Object.entries(cells.bl))("%s sits inside its cell, below its label", (name, c) => {
    const box = bl.fields[name];
    expect(box).toBeDefined();
    const [L, T, R, B] = c.cell;
    expect(box.x).toBeGreaterThanOrEqual(L + 3);
    expect(box.x + box.w).toBeLessThanOrEqual(R - 3);
    expect(box.y).toBeGreaterThanOrEqual(c.labelBottom + 2);
    expect(box.y + box.h).toBeLessThanOrEqual(B - 1);
    expect(box.y).toBeGreaterThanOrEqual(T);
  });

  test("every page-1 field of the form has a box and nothing extra", () => {
    expect(Object.keys(bl.fields).sort()).toEqual(Object.keys(cells.bl).sort());
  });

  test("no two boxes overlap", () => {
    const names = Object.keys(bl.fields);
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const a = bl.fields[names[i]];
        const b = bl.fields[names[j]];
        const overlap =
          a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect([names[i], names[j], overlap]).toEqual([names[i], names[j], false]);
      }
    }
  });

  test("the five cargo columns start on the same row, so line N lines up across columns", () => {
    const tops = ["ContainerNo", "Marks", "Description", "GrossWeight", "Measurement"].map(
      (n) => bl.fields[n].y
    );
    expect(new Set(tops).size).toBe(1);
  });

  test("the signature stays inside the signature cell, clear of the printed wording", () => {
    const s = bl.signature;
    const [L, T, R, B] = cells.signature.bl;
    expect(s.x).toBeGreaterThanOrEqual(L);
    expect(s.x + s.w).toBeLessThanOrEqual(R);
    expect(s.y).toBeGreaterThanOrEqual(T);
    expect(s.y + s.h).toBeLessThanOrEqual(B);
  });
});

describe("standard layout vs the printed form (attached sheet)", () => {
  test.each(["MTDNo", "PortOfLoading", "PortOfDischarge"])(
    "%s lines up with its printed label and stays clear of its neighbour",
    (name) => {
      const box = att.fields[name];
      const c = cells.attached[name];
      expect(box.y + BASELINE_OFFSET).toBeCloseTo(c.baseline, 0);
      expect(box.x).toBeGreaterThanOrEqual(c.minLeft);
      expect(box.x + box.w).toBeLessThanOrEqual(c.maxRight);
    }
  );

  test.each(["attachedSheetMarks", "attachedSheetDescription"])(
    "%s stays inside its column",
    (name) => {
      const box = att.fields[name];
      const [L, T, R, B] = cells.attached[name].cell;
      expect(box.x).toBeGreaterThanOrEqual(L + 3);
      expect(box.x + box.w).toBeLessThanOrEqual(R - 3);
      expect(box.y).toBeGreaterThanOrEqual(T);
      expect(box.y + box.h).toBeLessThanOrEqual(B);
    }
  );

  test('the "{n}" and "{total}" page numbers sit on the PAGE / OF line, between the printed words', () => {
    att.statics.forEach((s, i) => {
      const c = cells.attached.statics[i];
      expect(s.y + BASELINE_OFFSET).toBeCloseTo(c.baseline, 0);
      expect(s.x).toBeGreaterThanOrEqual(c.between[0]);
      expect(s.x).toBeLessThanOrEqual(c.between[1]);
    });
  });

  test("the signature stays in the empty bottom area, below the description column", () => {
    const s = att.signature;
    const [L, , R, B] = cells.signature.attached;
    expect(s.x).toBeGreaterThanOrEqual(L);
    expect(s.x + s.w).toBeLessThanOrEqual(R);
    expect(s.y).toBeGreaterThanOrEqual(att.fields.attachedSheetDescription.y + att.fields.attachedSheetDescription.h);
    expect(s.y + s.h).toBeLessThanOrEqual(B);
  });
});

describe("template structure", () => {
  test("every field except Job No is printed somewhere", () => {
    const printed = new Set([...Object.keys(bl.fields), ...Object.keys(att.fields)]);
    PRINTED_FIELDS.forEach((f) => expect(printed.has(f)).toBe(true));
  });

  test("all boxes lie inside the page", () => {
    [bl, att].forEach((p) =>
      Object.values(p.fields).forEach((b) => {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(PAGE_W);
        expect(b.y + b.h).toBeLessThanOrEqual(PAGE_H);
      })
    );
  });

  test("only known fields are placed", () => {
    [bl, att].forEach((p) =>
      Object.keys(p.fields).forEach((f) => expect(FIELD_META[f]).toBeDefined())
    );
  });

  test("a custom template falls back to the standard scan and boxes for pages it omits", () => {
    const t = resolveTemplate({ id: "x", name: "X", pages: { bl: { image: "data:img", fields: { Consignor: { x: 1, y: 2, w: 3, h: 4 } } } } });
    expect(t.pages.bl.image).toBe("data:img");
    expect(Object.keys(t.pages.bl.fields)).toEqual(["Consignor"]);
    expect(t.pages.attached).toBe(att);
  });
});

describe("what is typed is rendered exactly at its box", () => {
  test("each value appears once, positioned at its box's x/y/size", () => {
    const values = {};
    Object.keys(bl.fields).forEach((k) => (values[k] = `VAL-${k}`));
    const { container } = render(<PrintPage page={bl} values={values} />);
    Object.entries(bl.fields).forEach(([name, box]) => {
      const el = container.querySelector(`[data-field="${name}"]`);
      expect(el.textContent).toBe(`VAL-${name}`);
      expect(el.style.left).toBe(`${box.x}px`);
      expect(el.style.top).toBe(`${box.y}px`);
      expect(el.style.width).toBe(`${box.w}px`);
      expect(el.style.height).toBe(`${box.h}px`);
    });
  });

  test("multi-line values keep their line breaks; single-line ones never wrap", () => {
    const { container } = render(
      <PrintPage page={bl} values={{ Consignor: "A\nB", VesselVoyage: "X" }} />
    );
    expect(container.querySelector('[data-field="Consignor"]').style.whiteSpace).toBe("pre-wrap");
    expect(container.querySelector('[data-field="VesselVoyage"]').style.whiteSpace).toBe("pre");
  });
});
