/*
 * The print engine, rendered directly (no Firebase, no screens): PrintPage, AttachedPages, JobPages,
 * ScaledBox and resolveTemplate. What a printed B/L page may show, and when:
 *   - the red "Approved" stamp and the signature only when the B/L is signed AND the person left
 *     "show stamp" / "show signature" on (the signature also needs an image to draw)
 *   - "PAGE {n} OF {total}" per attached sheet
 *   - every value inside its own box, every box inside the page
 *   - the "BL DRAFT" / "ORIGINAL" stamp (and the white box under it) only when chosen
 */
import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  AttachedPages,
  JobPages,
  PageOverlay,
  PrintPage,
  ScaledBox,
  sheetValues,
  sheetsOf,
} from "../../components/PagePreview/PagePreview";
import { PAGE_H, PAGE_KEYS, PAGE_W, STANDARD_TEMPLATE, SIGN_PAD, paddedBox, resolveTemplate } from "../../templates/standard";
import { FIELD_META } from "../../templates/fields";

const std = STANDARD_TEMPLATE.pages;
const SIG = "data:image/png;base64,SIGIMG";
const px = (el, prop) => parseFloat(el.style[prop]);
const field = (root, name) => root.querySelector(`[data-field="${name}"]`);
const fieldsOf = (root, name) => Array.from(root.querySelectorAll(`[data-field="${name}"]`));
const signatureImgs = () => screen.queryAllByAltText("approval signature");
const stamps = () => screen.queryAllByText("Approved");

const job = (o = {}) => ({
  JobNo: "J1",
  Consignor: "ACME EXPORTS",
  Consignee: "GLOBEX LLC",
  MTDNo: "MTD-1",
  PortOfLoading: "NHAVA SHEVA",
  PortOfDischarge: "HAMBURG",
  typeText: "",
  sign: "false",
  showStamp: true,
  showSignature: true,
  attachedSheets: [{ id: 1, marks: "MARKS 1", description: "DESC 1" }],
  ...o,
});

// A custom layout the way the designer saves it (bltemplates/{id}): nothing but name, pages, ...
const customLayout = (pages, o = {}) => ({ id: "custom", name: "Custom", pages, updatedBy: "admin@bd.test", ...o });

// ======================================================================= resolveTemplate
describe("resolveTemplate", () => {
  test("nothing, an unknown layout or the standard id gives the built-in Standard layout", () => {
    expect(resolveTemplate(undefined)).toBe(STANDARD_TEMPLATE);
    expect(resolveTemplate(null)).toBe(STANDARD_TEMPLATE);
    expect(resolveTemplate({ id: "standard" })).toBe(STANDARD_TEMPLATE);
  });

  test("the standard layout has both pages with their boxes, a signature slot and an approval slot", () => {
    expect(PAGE_KEYS).toEqual(["bl", "attached"]);
    PAGE_KEYS.forEach((k) => {
      expect(std[k].image).toBeTruthy();
      expect(Object.keys(std[k].fields).length).toBeGreaterThan(0);
      expect(std[k].signature).toEqual(expect.objectContaining({ x: expect.any(Number), w: expect.any(Number) }));
      expect(std[k].approval).toEqual(expect.objectContaining({ x: expect.any(Number), w: expect.any(Number) }));
    });
  });

  test("a custom page without approval and signature slots inherits both from the standard page", () => {
    const t = resolveTemplate(customLayout({ bl: { image: "data:x", fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } }, statics: [] } }));
    expect(t.pages.bl.signature).toEqual(std.bl.signature);
    expect(t.pages.bl.approval).toEqual(std.bl.approval);
    expect(t.pages.bl.stamp).toEqual(std.bl.stamp);
  });

  test("a custom page that has its own approval / signature slot keeps it", () => {
    const own = { x: 5, y: 6, w: 70, h: 20 };
    const t = resolveTemplate(customLayout({ bl: { fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } }, approval: own, signature: own } }));
    expect(t.pages.bl.approval).toEqual(own);
    expect(t.pages.bl.signature).toEqual(own);
  });

  test("a layout page without its own scan uses the standard scan; one with a scan uses its own", () => {
    const t = resolveTemplate(customLayout({ bl: { fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } } }, attached: { image: "data:att", fields: {} } }));
    expect(t.pages.bl.image).toBe(std.bl.image);
    expect(t.pages.attached.image).toBe("data:att");
  });

  test("a page the layout leaves out is the whole standard page", () => {
    const t = resolveTemplate(customLayout({ bl: { fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } } } }));
    expect(t.pages.attached).toBe(std.attached);
  });

  test("a page without fields keeps the standard boxes and statics; with fields it takes its own and only its own statics", () => {
    const onlyScan = resolveTemplate(customLayout({ attached: { image: "data:att" } }));
    expect(onlyScan.pages.attached.fields).toEqual(std.attached.fields);
    expect(onlyScan.pages.attached.statics).toEqual(std.attached.statics);
    const own = resolveTemplate(customLayout({ attached: { fields: { MTDNo: { x: 1, y: 2, w: 30, h: 20 } } } }));
    expect(own.pages.attached.fields).toEqual({ MTDNo: { x: 1, y: 2, w: 30, h: 20 } });
    expect(own.pages.attached.statics).toEqual([]); // no stray "{n}" from the standard sheet
    const withStatics = resolveTemplate(customLayout({ attached: { fields: {}, statics: [{ x: 1, y: 2, text: "{n}/{total}" }] } }));
    expect(withStatics.pages.attached.statics).toEqual([{ x: 1, y: 2, text: "{n}/{total}" }]);
  });

  test("the layout's own name and id survive", () => {
    const t = resolveTemplate(customLayout({}, { name: "Wide letterhead", id: "wide" }));
    expect(t).toMatchObject({ id: "wide", name: "Wide letterhead" });
  });

  test("a layout with no pages at all resolves to the standard pages", () => {
    const t = resolveTemplate({ id: "empty", name: "Empty" });
    expect(t.pages.bl).toBe(std.bl);
    expect(t.pages.attached).toBe(std.attached);
  });
});

// ======================================================================= approval stamp / signature
describe("PrintPage: approval stamp and signature", () => {
  const page = (props = {}) => render(<PrintPage page={std.bl} signatureSrc={SIG} {...props} />);

  test("a signed B/L shows the Approved stamp and the signature", () => {
    page({ signed: true });
    expect(stamps()).toHaveLength(1);
    expect(signatureImgs()).toHaveLength(1);
    expect(signatureImgs()[0].getAttribute("src")).toBe(SIG);
  });

  test("an unsigned B/L shows neither, whatever the switches say", () => {
    page({ signed: false, showStamp: true, showSignature: true });
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(0);
  });

  test("signed with showStamp off: no stamp, the signature stays", () => {
    page({ signed: true, showStamp: false });
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(1);
  });

  test("signed with showSignature off: no signature, the stamp stays", () => {
    page({ signed: true, showSignature: false });
    expect(signatureImgs()).toHaveLength(0);
    expect(stamps()).toHaveLength(1);
  });

  test("both switches off: neither (the signed B/L prints clean)", () => {
    page({ signed: true, showStamp: false, showSignature: false });
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(0);
  });

  test("the switches default to on", () => {
    page({ signed: true });
    expect(stamps()).toHaveLength(1);
    expect(signatureImgs()).toHaveLength(1);
  });

  test("the signature needs an image to draw: without signatureSrc only the stamp prints", () => {
    page({ signed: true, signatureSrc: null });
    expect(signatureImgs()).toHaveLength(0);
    expect(stamps()).toHaveLength(1);
  });

  test("the stamp and the signature sit in the page's approval / signature slots", () => {
    page({ signed: true });
    const st = stamps()[0];
    expect([px(st, "left"), px(st, "top"), px(st, "width"), px(st, "height")]).toEqual([std.bl.approval.x, std.bl.approval.y, std.bl.approval.w, std.bl.approval.h]);
    // the signature picture covers its slot plus SIGN_PAD on every side, so it can overlap the stamp
    const sg = signatureImgs()[0];
    const pad = paddedBox(std.bl.signature);
    expect([px(sg, "left"), px(sg, "top"), px(sg, "width"), px(sg, "height")]).toEqual([pad.x, pad.y, pad.w, pad.h]);
    expect(pad).toEqual({
      x: std.bl.signature.x - std.bl.signature.w * SIGN_PAD,
      y: std.bl.signature.y - std.bl.signature.h * SIGN_PAD,
      w: std.bl.signature.w * 2,
      h: std.bl.signature.h * 2,
    });
  });

  test("a page that has no approval / signature slot draws neither (nothing to place them in)", () => {
    const { approval, signature, ...bare } = std.bl; // eslint-disable-line no-unused-vars
    render(<PrintPage page={bare} signed signatureSrc={SIG} />);
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(0);
  });
});

// ======================================================================= JobPages
describe("JobPages: what a whole B/L prints", () => {
  const renderJob = (j, extra = {}) =>
    render(<JobPages job={j} template={STANDARD_TEMPLATE} signatureSrc={SIG} {...extra} />);

  test("sign 'true' and the legacy boolean true count as signed; 'false', false and missing do not", () => {
    [{ sign: "true" }, { sign: true }].forEach((o) => {
      const { unmount } = renderJob(job(o));
      expect(stamps().length).toBeGreaterThan(0);
      unmount();
    });
    [{ sign: "false" }, { sign: false }, { sign: undefined }].forEach((o) => {
      const { unmount } = renderJob(job(o));
      expect(stamps()).toHaveLength(0);
      expect(signatureImgs()).toHaveLength(0);
      unmount();
    });
  });

  test("stamp and signature print on the B/L page AND on every attached sheet", () => {
    renderJob(job({ sign: "true", attachedSheets: [{ id: 1 }, { id: 2 }, { id: 3 }] }));
    expect(stamps()).toHaveLength(4);
    expect(signatureImgs()).toHaveLength(4);
  });

  test("the person's Hide stamp / Hide sign choices (showStamp / showSignature false) are honoured", () => {
    const { unmount } = renderJob(job({ sign: "true", showStamp: false }));
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs().length).toBeGreaterThan(0);
    unmount();
    renderJob(job({ sign: "true", showSignature: false }));
    expect(signatureImgs()).toHaveLength(0);
    expect(stamps().length).toBeGreaterThan(0);
  });

  test("old B/Ls that never stored showStamp / showSignature still print them (only an explicit false hides)", () => {
    const j = job({ sign: "true" });
    delete j.showStamp;
    delete j.showSignature;
    renderJob(j);
    expect(stamps().length).toBeGreaterThan(0);
    expect(signatureImgs().length).toBeGreaterThan(0);
  });

  test("an unsigned B/L never shows them even when a signature image is available", () => {
    renderJob(job({ sign: "false" }));
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(0);
  });

  test("a custom layout page without approval / signature slots inherits them from the standard one", () => {
    const t = resolveTemplate(
      customLayout({
        bl: { image: "data:bl", fields: { Consignor: { x: 1, y: 2, w: 300, h: 30 } }, statics: [] },
        attached: { image: "data:att", fields: { MTDNo: { x: 1, y: 2, w: 100, h: 13 } }, statics: [] },
      })
    );
    render(<JobPages job={job({ sign: "true" })} template={t} signatureSrc={SIG} />);
    expect(stamps()).toHaveLength(2);
    expect(signatureImgs()).toHaveLength(2);
    expect(px(signatureImgs()[0], "left")).toBe(paddedBox(std.bl.signature).x);
    expect(px(stamps()[1], "left")).toBe(std.attached.approval.x);
  });

  test("the B/L page prints the B/L's values in the layout's boxes; the attached sheet prints marks and description", () => {
    const { container } = renderJob(job());
    expect(field(container, "Consignor").textContent).toBe("ACME EXPORTS");
    expect(field(container, "MTDNo")).not.toBeNull();
    expect(field(container, "attachedSheetMarks").textContent).toBe("MARKS 1");
    expect(field(container, "attachedSheetDescription").textContent).toBe("DESC 1");
    // MTD No, ports are shared with the attached sheet: printed on both pages
    expect(fieldsOf(container, "MTDNo").map((e) => e.textContent)).toEqual(["MTD-1", "MTD-1"]);
    expect(fieldsOf(container, "PortOfLoading").map((e) => e.textContent)).toEqual(["NHAVA SHEVA", "NHAVA SHEVA"]);
  });

  test("Job No is filing data and is never printed", () => {
    const { container } = renderJob(job({ JobNo: "SECRET-JOB-77" }));
    expect(container.textContent).not.toContain("SECRET-JOB-77");
  });

  test("a legacy B/L with only the old single attached marks/description prints one sheet", () => {
    const { container } = renderJob(job({ attachedSheets: undefined, attachedSheetMarks: "OLD MARKS", attachedSheetDescription: "OLD DESC" }));
    expect(fieldsOf(container, "attachedSheetMarks").map((e) => e.textContent)).toEqual(["OLD MARKS"]);
    expect(fieldsOf(container, "attachedSheetDescription").map((e) => e.textContent)).toEqual(["OLD DESC"]);
  });

  test("a B/L with no sheets at all still prints one (empty) attached page", () => {
    const { container } = renderJob(job({ attachedSheets: [] }));
    expect(container.querySelectorAll('img[alt="Form background"]')).toHaveLength(2);
  });

  test("page numbers: with several sheets each page gets its own 'n' and the same total", () => {
    const sheets = [1, 2, 3].map((i) => ({ id: i, marks: `M${i}`, description: `D${i}` }));
    const { container } = renderJob(job({ attachedSheets: sheets }));
    const pages = Array.from(container.querySelectorAll('img[alt="Form background"]')).map((i) => i.parentElement);
    expect(pages).toHaveLength(4); // B/L + 3 sheets
    const numbers = pages.slice(1).map((p) => Array.from(p.children).filter((c) => !c.getAttribute("data-field") && c.tagName === "DIV" && /^\d+$/.test(c.textContent)).map((c) => c.textContent));
    expect(numbers).toEqual([["1", "3"], ["2", "3"], ["3", "3"]]);
    // the B/L page itself has no page numbers and nothing is left unreplaced
    expect(container.textContent).not.toMatch(/\{n\}|\{total\}/);
    expect(Array.from(pages[0].children).some((c) => !c.getAttribute("data-field") && /^\d+$/.test(c.textContent))).toBe(false);
  });

  test("one sheet is page 1 of 1", () => {
    const { container } = renderJob(job());
    const sheetPage = container.querySelectorAll('img[alt="Form background"]')[1].parentElement;
    const nums = Array.from(sheetPage.children).filter((c) => !c.getAttribute("data-field") && /^\d+$/.test(c.textContent)).map((c) => c.textContent);
    expect(nums).toEqual(["1", "1"]);
  });

  test("each sheet's marks and description are in its own page, not another one", () => {
    const sheets = [1, 2, 3].map((i) => ({ id: i, marks: `MARKS-${i}`, description: `DESC-${i}` }));
    const { container } = renderJob(job({ attachedSheets: sheets }));
    const pages = Array.from(container.querySelectorAll('img[alt="Form background"]')).map((i) => i.parentElement).slice(1);
    pages.forEach((p, i) => {
      expect(field(p, "attachedSheetMarks").textContent).toBe(`MARKS-${i + 1}`);
      expect(field(p, "attachedSheetDescription").textContent).toBe(`DESC-${i + 1}`);
      expect(p.textContent).not.toContain(`MARKS-${((i + 1) % 3) + 1}`);
    });
    // and the B/L page holds none of the sheet texts
    const bl = container.querySelectorAll('img[alt="Form background"]')[0].parentElement;
    expect(bl.textContent).not.toContain("MARKS-");
  });

  test("every page break is declared: a break after the B/L page and between sheets, none after the last sheet", () => {
    const { container } = renderJob(job({ attachedSheets: [{ id: 1 }, { id: 2 }] }));
    const blocks = Array.from(container.firstChild.children);
    expect(blocks).toHaveLength(3);
    expect(blocks[0].style.pageBreakAfter).toBe("always");
    expect(blocks[1].style.pageBreakAfter).toBe("always");
    expect(blocks[2].style.pageBreakAfter).toBe("auto");
  });

  test("the ref reaches the printable element", () => {
    const ref = React.createRef();
    render(<JobPages ref={ref} job={job()} template={STANDARD_TEMPLATE} signatureSrc={SIG} />);
    expect(ref.current).toBeTruthy();
    expect(ref.current.querySelector('[data-field="Consignor"]')).toBeTruthy();
  });
});

// ======================================================================= attached pages
describe("AttachedPages", () => {
  const sheets3 = [1, 2, 3].map((i) => ({ id: i, marks: `MARKS-${i}`, description: `DESC-${i}` }));
  const j = job({ attachedSheets: sheets3 });

  test("one page per sheet with 'n' 'total' replaced for each (3 sheets -> 1/3, 2/3, 3/3)", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} scaled={false} />);
    const pages = Array.from(container.querySelectorAll("[data-sheet]"));
    expect(pages).toHaveLength(3);
    pages.forEach((p, i) => {
      const nums = Array.from(p.querySelectorAll("div")).filter((d) => !d.getAttribute("data-field") && /^\d+$/.test(d.textContent) && d.children.length === 0).map((d) => d.textContent);
      expect(nums).toEqual([String(i + 1), "3"]);
    });
    expect(container.textContent).not.toContain("{");
  });

  test("each sheet's marks and description are printed in that sheet's own page", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} scaled={false} />);
    [0, 1, 2].forEach((i) => {
      const p = container.querySelector(`[data-sheet="${i}"]`);
      expect(field(p, "attachedSheetMarks").textContent).toBe(`MARKS-${i + 1}`);
      expect(field(p, "attachedSheetDescription").textContent).toBe(`DESC-${i + 1}`);
      expect(field(p, "MTDNo").textContent).toBe("MTD-1");
    });
  });

  test("an explicit `sheets` list overrides the job's", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} sheets={[{ id: "x", marks: "ONLY", description: "ONE" }]} scaled={false} />);
    expect(container.querySelectorAll("[data-sheet]")).toHaveLength(1);
    expect(field(container, "attachedSheetMarks").textContent).toBe("ONLY");
  });

  test("a page break follows every sheet but the last", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} scaled={false} />);
    const pages = Array.from(container.querySelectorAll("[data-sheet]"));
    expect(pages.map((p) => p.style.pageBreakAfter)).toEqual(["always", "always", "auto"]);
  });

  test("signed: every sheet gets the stamp and the signature; unsigned: none", () => {
    const { unmount } = render(<AttachedPages page={std.attached} job={j} signed signatureSrc={SIG} scaled={false} />);
    expect(stamps()).toHaveLength(3);
    expect(signatureImgs()).toHaveLength(3);
    unmount();
    render(<AttachedPages page={std.attached} job={j} signatureSrc={SIG} scaled={false} />);
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(0);
  });

  test("overflow reports are keyed per sheet: attached-<n>:<field>", () => {
    const report = jest.fn();
    render(<AttachedPages page={std.attached} job={j} report={report} scaled={false} />);
    const keys = report.mock.calls.map((c) => c[0]);
    expect(keys).toContain("attached-0:attachedSheetMarks");
    expect(keys).toContain("attached-2:attachedSheetDescription");
    expect(keys).not.toContain("attached-3:attachedSheetMarks");
  });

  test("clicking a box with onPick reports the field and WHICH sheet", () => {
    const onPick = jest.fn();
    const { container } = render(<AttachedPages page={std.attached} job={j} onPick={onPick} scaled={false} />);
    fireEvent.click(within(container.querySelector('[data-sheet-overlay="1"]')).getByRole("button", { name: "Edit Attached Marks" }));
    expect(onPick).toHaveBeenCalledWith("attachedSheetMarks", 1);
  });

  test("only the active sheet highlights the active field", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} onPick={() => {}} activeField="attachedSheetMarks" activeSheet={2} scaled={false} />);
    const hot = Array.from(container.querySelectorAll('[data-overlay][data-active="true"]'));
    expect(hot).toHaveLength(1);
    expect(hot[0].getAttribute("data-overlay")).toBe("attachedSheetMarks");
    expect(container.querySelector('[data-sheet-overlay="2"]').contains(hot[0])).toBe(true);
  });

  test("scaled (the default) wraps the sheets in a box as tall as the sheets", () => {
    const { container } = render(<AttachedPages page={std.attached} job={j} />);
    expect(container.querySelectorAll("[data-sheet]")).toHaveLength(3);
    expect(container.firstChild.firstChild.style.height).toBe(`${PAGE_H * 3}px`);
  });
});

describe("sheetsOf / sheetValues", () => {
  test("sheetsOf gives the sheets, or one legacy sheet from the old mirror fields, or one empty sheet", () => {
    expect(sheetsOf({ attachedSheets: [{ id: 1, marks: "a", description: "b" }, { id: 2, marks: "c", description: "d" }] })).toHaveLength(2);
    expect(sheetsOf({ attachedSheetMarks: "M", attachedSheetDescription: "D" })).toEqual([{ id: 1, marks: "M", description: "D" }]);
    expect(sheetsOf({})).toEqual([{ id: 1, marks: "", description: "" }]);
    expect(sheetsOf({ attachedSheets: [] })).toHaveLength(1);
  });

  test("sheetValues maps one sheet onto the attached page's fields", () => {
    expect(sheetValues({ MTDNo: "T", PortOfLoading: "A", PortOfDischarge: "B", Consignor: "X" }, { marks: "m", description: "d" })).toEqual({
      MTDNo: "T",
      PortOfLoading: "A",
      PortOfDischarge: "B",
      attachedSheetMarks: "m",
      attachedSheetDescription: "d",
    });
  });
});

// ======================================================================= boxes
describe("every value prints inside its box, every box inside the page", () => {
  const filled = () =>
    Object.fromEntries(Object.keys(FIELD_META).map((k) => [k, `value of ${k}`]));

  const insidePage = (root) => {
    const els = Array.from(root.querySelectorAll("[data-field]"));
    expect(els.length).toBeGreaterThan(0);
    els.forEach((el) => {
      expect(px(el, "left")).toBeGreaterThanOrEqual(0);
      expect(px(el, "top")).toBeGreaterThanOrEqual(0);
      expect(px(el, "left") + px(el, "width")).toBeLessThanOrEqual(PAGE_W + 0.5);
      expect(px(el, "top") + px(el, "height")).toBeLessThanOrEqual(PAGE_H + 0.5);
    });
  };

  test("a value is rendered in the box of the layout, at its left/top/width/height", () => {
    PAGE_KEYS.forEach((k) => {
      const { container, unmount } = render(<PrintPage page={std[k]} values={filled()} />);
      Object.entries(std[k].fields).forEach(([name, b]) => {
        const el = field(container, name);
        expect(el.textContent).toBe(`value of ${name}`);
        expect([px(el, "left"), px(el, "top"), px(el, "width"), px(el, "height")]).toEqual([b.x, b.y, b.w, b.h]);
      });
      unmount();
    });
  });

  test("the standard layout keeps every box inside the page", () => {
    PAGE_KEYS.forEach((k) => {
      const { container, unmount } = render(<PrintPage page={std[k]} values={filled()} />);
      insidePage(container);
      unmount();
    });
  });

  test("the statics (page numbers) are inside the page too", () => {
    const { container } = render(<PrintPage page={std.attached} pageNo={2} pageTotal={3} />);
    const stat = Array.from(container.querySelectorAll("div")).filter((d) => !d.getAttribute("data-field") && d.children.length === 0 && /^\d+$/.test(d.textContent));
    expect(stat.length).toBe(2);
    stat.forEach((el) => {
      expect(px(el, "left")).toBeGreaterThanOrEqual(0);
      expect(px(el, "left")).toBeLessThanOrEqual(PAGE_W);
      expect(px(el, "top")).toBeLessThanOrEqual(PAGE_H);
    });
  });

  test("a field the layout does not place is simply not printed", () => {
    const { container } = render(<PrintPage page={{ image: "x", fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } } }} values={{ Consignor: "A", Consignee: "B" }} />);
    expect(field(container, "Consignee")).toBeNull();
    expect(container.textContent).not.toContain("B");
  });

  test("multi-line fields keep their line breaks; one-line fields do not wrap", () => {
    const { container } = render(<PrintPage page={std.bl} values={{ Consignor: "LINE1\nLINE2", MTDNo: "ONE LINE" }} />);
    expect(field(container, "Consignor").textContent).toBe("LINE1\nLINE2");
    expect(field(container, "Consignor").style.whiteSpace).toBe("pre-wrap");
    expect(field(container, "MTDNo").style.whiteSpace).toBe("pre");
  });

  test("the page is A4 sized and the printed element carries no interactive layer", () => {
    const { container } = render(<PrintPage page={std.bl} values={filled()} signed signatureSrc={SIG} />);
    expect(container.firstChild.style.width).toBe("21cm");
    expect(container.firstChild.style.height).toBe("29.7cm");
    expect(container.querySelector("[data-overlay]")).toBeNull();
  });
});

// ======================================================================= hidden background
describe("hiding the form background (printing on pre-printed paper)", () => {
  test("hidden hides the scan but still prints the values", () => {
    const { container } = render(<PrintPage page={std.bl} values={{ Consignor: "ACME" }} hidden />);
    expect(container.querySelector('img[alt="Form background"]').hidden).toBe(true);
    expect(field(container, "Consignor").textContent).toBe("ACME");
  });

  test("by default the scan is shown", () => {
    const { container } = render(<PrintPage page={std.bl} />);
    const img = container.querySelector('img[alt="Form background"]');
    expect(img.hidden).toBe(false);
    expect(img.getAttribute("src")).toBe(std.bl.image);
  });

  test("JobPages hides the scan of every page", () => {
    const { container } = render(<JobPages job={job({ attachedSheets: [{ id: 1 }, { id: 2 }] })} template={STANDARD_TEMPLATE} hidden />);
    const imgs = container.querySelectorAll('img[alt="Form background"]');
    expect(imgs).toHaveLength(3);
    imgs.forEach((i) => expect(i.hidden).toBe(true));
  });

  test("AttachedPages hides the scan of every sheet", () => {
    const { container } = render(<AttachedPages page={std.attached} job={job({ attachedSheets: [{ id: 1 }, { id: 2 }] })} hidden scaled={false} />);
    container.querySelectorAll('img[alt="Form background"]').forEach((i) => expect(i.hidden).toBe(true));
  });
});

// ======================================================================= BL DRAFT / ORIGINAL
describe("the BL DRAFT / ORIGINAL stamp and its white cover box", () => {
  // the white box that hides the pre-printed "NON-NEGOTIABLE" is the only element drawn at the stamp slot
  const coverBox = (container) => container.querySelector(`div[style*="left: ${std.bl.stamp.x}px"][style*="top: ${std.bl.stamp.y}px"]`);

  test("no choice: no stamp text and no white box (the pre-printed text stays visible)", () => {
    const { container } = render(<PrintPage page={std.bl} typeText="" />);
    expect(coverBox(container)).toBeNull();
    expect(screen.queryByText("BL DRAFT")).toBeNull();
    expect(screen.queryByText("ORIGINAL")).toBeNull();
  });

  test("'bl' covers the pre-printed text with a white box saying BL DRAFT", () => {
    const { container } = render(<PrintPage page={std.bl} typeText="bl" />);
    const c = coverBox(container);
    expect(c).not.toBeNull();
    expect(c.textContent).toBe("BL DRAFT");
    expect(c.style.background).toMatch(/#fff|rgb\(255, 255, 255\)/);
    expect([px(c, "width"), px(c, "height")]).toEqual([std.bl.stamp.w, std.bl.stamp.h]);
    expect(screen.queryByText("ORIGINAL")).toBeNull();
  });

  test("'original' says ORIGINAL in red", () => {
    const { container } = render(<PrintPage page={std.bl} typeText="original" />);
    const c = coverBox(container);
    expect(c.textContent).toBe("ORIGINAL");
    expect(c.style.color).toMatch(/#ef4444|rgb\(239, 68, 68\)/);
    expect(screen.queryByText("BL DRAFT")).toBeNull();
  });

  test("any other typeText draws nothing", () => {
    const { container } = render(<PrintPage page={std.bl} typeText="something-else" />);
    expect(coverBox(container)).toBeNull();
  });

  test("with the form hidden the white box is drawn but empty, whatever was chosen", () => {
    ["", "bl", "original"].forEach((t) => {
      const { container, unmount } = render(<PrintPage page={std.bl} typeText={t} hidden />);
      const c = coverBox(container);
      expect(c).not.toBeNull();
      expect(c.textContent).toBe("");
      unmount();
    });
  });

  test("the attached sheet has no stamp slot: typeText never draws on it", () => {
    render(<PrintPage page={std.attached} typeText="bl" />);
    expect(screen.queryByText("BL DRAFT")).toBeNull();
  });

  test("JobPages: the draft stamp prints on the B/L page only, not on the sheets", () => {
    render(<JobPages job={job({ typeText: "bl", attachedSheets: [{ id: 1 }, { id: 2 }] })} template={STANDARD_TEMPLATE} />);
    expect(screen.getAllByText("BL DRAFT")).toHaveLength(1);
  });

  test("a custom layout page without a stamp slot inherits the standard one", () => {
    const t = resolveTemplate(customLayout({ bl: { image: "data:x", fields: { Consignor: { x: 1, y: 2, w: 30, h: 20 } } } }));
    render(<JobPages job={job({ typeText: "original" })} template={t} />);
    expect(screen.getAllByText("ORIGINAL")).toHaveLength(1);
  });
});

// ======================================================================= scans
describe("which scan is printed", () => {
  test("a layout without a scan of its own prints on the standard scan", () => {
    const t = resolveTemplate(customLayout({ bl: { fields: { Consignor: { x: 1, y: 2, w: 300, h: 30 } } } }));
    const { container } = render(<JobPages job={job()} template={t} />);
    const imgs = container.querySelectorAll('img[alt="Form background"]');
    expect(imgs[0].getAttribute("src")).toBe(std.bl.image);
    expect(imgs[1].getAttribute("src")).toBe(std.attached.image);
  });

  test("a layout with its own scan for the B/L page prints on it; the attached sheet keeps the standard scan", () => {
    const t = resolveTemplate(customLayout({ bl: { image: "data:image/jpeg;base64,OWN", fields: { Consignor: { x: 1, y: 2, w: 300, h: 30 } } } }));
    const { container } = render(<JobPages job={job()} template={t} />);
    const imgs = container.querySelectorAll('img[alt="Form background"]');
    expect(imgs[0].getAttribute("src")).toBe("data:image/jpeg;base64,OWN");
    expect(imgs[1].getAttribute("src")).toBe(std.attached.image);
    expect(field(container.firstChild.firstChild, "Consignor").style.left).toBe("1px");
  });
});

// ======================================================================= ScaledBox / overlay
describe("ScaledBox and PageOverlay (preview only)", () => {
  test("ScaledBox reserves the height of the pages it holds", () => {
    const { container } = render(
      <ScaledBox pages={2}>
        <div data-testid="inner" />
      </ScaledBox>
    );
    expect(screen.getByTestId("inner")).toBeTruthy();
    expect(container.firstChild.firstChild.style.height).toBe(`${PAGE_H * 2}px`);
  });

  test("PageOverlay is click-through unless onPick is given, and boxes report their field name", () => {
    const onPick = jest.fn();
    const { container, rerender } = render(<PageOverlay page={std.bl} />);
    expect(container.firstChild.style.pointerEvents).toBe("none");
    expect(screen.queryByRole("button")).toBeNull();
    rerender(<PageOverlay page={std.bl} onPick={onPick} activeField="Consignee" />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Port of Loading" }));
    expect(onPick).toHaveBeenCalledWith("PortOfLoading");
    expect(container.querySelector('[data-overlay="Consignee"]').getAttribute("data-active")).toBe("true");
    expect(container.querySelector('[data-overlay="Consignor"]').getAttribute("data-active")).toBeNull();
  });
});

// ======================================================================= the admin's stamp picture
describe("PrintPage: the admin's stamp picture", () => {
  const STAMP_IMG = "data:image/png;base64,STAMP";
  const stampImgs = () => screen.queryAllByAltText("approval stamp");
  const page = (props = {}) => render(<PrintPage page={std.bl} signatureSrc={SIG} stampSrc={STAMP_IMG} {...props} />);

  test("a stamp picture replaces the built-in red Approved box", () => {
    page({ signed: true });
    expect(stampImgs()).toHaveLength(1);
    expect(stampImgs()[0].getAttribute("src")).toBe(STAMP_IMG);
    expect(stamps()).toHaveLength(0);
  });

  test("without a stamp picture the built-in Approved box prints", () => {
    page({ signed: true, stampSrc: null });
    expect(stampImgs()).toHaveLength(0);
    expect(stamps()).toHaveLength(1);
  });

  test("the stamp picture covers the approval slot plus padding, like the signature, and multiplies over what is under it", () => {
    page({ signed: true });
    const st = stampImgs()[0];
    const pad = paddedBox(std.bl.approval);
    expect([px(st, "left"), px(st, "top"), px(st, "width"), px(st, "height")]).toEqual([pad.x, pad.y, pad.w, pad.h]);
    expect(st.style.mixBlendMode).toBe("multiply");
    expect(signatureImgs()[0].style.mixBlendMode).toBe("multiply");
  });

  test("the signature is drawn after (above) the stamp, and the two areas overlap on the standard layout", () => {
    page({ signed: true });
    const st = stampImgs()[0];
    const sg = signatureImgs()[0];
    expect(st.compareDocumentPosition(sg) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const a = paddedBox(std.bl.approval);
    const b = paddedBox(std.bl.signature);
    const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(overlap).toBe(true);
  });

  test("Hide stamp hides the picture; Hide sign hides only the signature", () => {
    const { unmount } = page({ signed: true, showStamp: false });
    expect(stampImgs()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(1);
    unmount();
    page({ signed: true, showSignature: false });
    expect(stampImgs()).toHaveLength(1);
    expect(signatureImgs()).toHaveLength(0);
  });

  test("an unsigned B/L never shows the stamp picture", () => {
    page({ signed: false });
    expect(stampImgs()).toHaveLength(0);
    expect(stamps()).toHaveLength(0);
  });

  test("a page without an approval slot cannot show the stamp picture", () => {
    const { approval, ...bare } = std.bl; // eslint-disable-line no-unused-vars
    render(<PrintPage page={bare} signed stampSrc={STAMP_IMG} signatureSrc={SIG} />);
    expect(stampImgs()).toHaveLength(0);
  });

  test("JobPages: the stamp picture prints on the B/L page and on every attached sheet", () => {
    render(<JobPages job={job({ sign: "true", attachedSheets: [{ id: 1, marks: "a", description: "b" }, { id: 2, marks: "c", description: "d" }] })} template={STANDARD_TEMPLATE} signatureSrc={SIG} stampSrc={STAMP_IMG} />);
    expect(stampImgs()).toHaveLength(3);
    expect(stamps()).toHaveLength(0);
    expect(signatureImgs()).toHaveLength(3);
  });

  test("AttachedPages: every sheet gets the stamp picture; an unsigned one none", () => {
    const j = { ...job(), attachedSheets: [{ id: 1, marks: "a", description: "b" }, { id: 2, marks: "c", description: "d" }] };
    const { unmount } = render(<AttachedPages page={std.attached} job={j} signed signatureSrc={SIG} stampSrc={STAMP_IMG} scaled={false} />);
    expect(stampImgs()).toHaveLength(2);
    unmount();
    render(<AttachedPages page={std.attached} job={j} signatureSrc={SIG} stampSrc={STAMP_IMG} scaled={false} />);
    expect(stampImgs()).toHaveLength(0);
  });
});

// ======================================================================= print style
describe("the page style sent to the printer", () => {
  const { PRINT_PAGE_STYLE } = require("../../utils/jobs");

  test("A4 with no page margin and no body margin (a stray margin pushes the page onto a second sheet)", () => {
    expect(PRINT_PAGE_STYLE).toMatch(/@page\s*{\s*size:\s*A4;\s*margin:\s*0;\s*}/);
    expect(PRINT_PAGE_STYLE).toMatch(/html,\s*body\s*{\s*margin:\s*0/);
  });

  test("backgrounds and colours print exactly as shown (stamp tint, red stamp, blue ink)", () => {
    expect(PRINT_PAGE_STYLE).toMatch(/-webkit-print-color-adjust:\s*exact/);
    expect(PRINT_PAGE_STYLE).toMatch(/print-color-adjust:\s*exact/);
  });

  test("one A4 page is exactly as big as the preview page (so nothing spills onto a blank sheet)", () => {
    // 21 cm x 29.7 cm at 96 dpi
    expect(PAGE_W).toBeCloseTo((21 / 2.54) * 96, 0);
    expect(PAGE_H).toBeCloseTo((29.7 / 2.54) * 96, 0);
  });
});
