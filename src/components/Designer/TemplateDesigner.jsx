import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { deleteTemplate, saveTemplate } from "../../services/templates";
import { UserAuth } from "../../context/AuthContext";
import { PrintPage, ScaledBox } from "../PagePreview/PagePreview";
import { useTemplates } from "../../hooks/useTemplates";
import { FIELD_META, PRINTED_FIELDS, SAMPLE, SUGGESTED } from "../../templates/fields";
import {
  PAGE_H,
  PAGE_KEYS,
  PAGE_TITLES,
  PAGE_W,
  STANDARD_TEMPLATE,
  resolveTemplate,
} from "../../templates/standard";
import { cellAt } from "../../utils/cellDetect";
import { compressImage, loadLineMasks } from "../../utils/image";
import { btn, card, input as INPUT } from "../ui";

const MIN_W = 10;
const MIN_H = 8;
const BTN = "rounded-md px-3 py-1.5 text-sm font-semibold transition-colors";

const clone = (o) => JSON.parse(JSON.stringify(o));
const half = (v) => Math.round(v * 2) / 2;
const labelOf = (name) => (FIELD_META[name] && FIELD_META[name].label) || name;

// A new layout starts as a copy of the standard boxes (no scan of its own yet),
// so replacing a scan only means nudging boxes instead of placing all of them.
function newDraft() {
  const pages = {};
  PAGE_KEYS.forEach((k) => {
    const { image, ...rest } = STANDARD_TEMPLATE.pages[k]; // eslint-disable-line no-unused-vars
    pages[k] = clone(rest);
  });
  return { id: null, name: "", pages };
}

function draftFrom(template) {
  const d = newDraft();
  d.id = template.id;
  d.name = template.name;
  PAGE_KEYS.forEach((k) => {
    const p = template.pages && template.pages[k];
    if (p) d.pages[k] = { ...d.pages[k], ...clone(p) };
  });
  return d;
}

function clampBox(b) {
  const w = Math.max(MIN_W, Math.min(b.w, PAGE_W));
  const h = Math.max(MIN_H, Math.min(b.h, PAGE_H));
  return {
    x: half(Math.min(Math.max(0, b.x), PAGE_W - w)),
    y: half(Math.min(Math.max(0, b.y), PAGE_H - h)),
    w: half(w),
    h: half(h),
  };
}

// Embedded in the admin screen ("Document setup"); the admin screen owns the toast container,
// the top bar and the page chrome.
const TemplateDesigner = () => {
  const { user } = UserAuth();
  const { custom } = useTemplates();
  const [draft, setDraft] = useState(newDraft);
  const [page, setPage] = useState("bl");
  const [selected, setSelected] = useState(null); // a field name
  const [showSample, setShowSample] = useState(true);
  const [masks, setMasks] = useState({});
  const [hover, setHover] = useState(null);
  const [drawing, setDrawing] = useState(null);
  const drawRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [tight, setTight] = useState({});
  const [saving, setSaving] = useState(false);
  const overlayRef = useRef();
  const fileRef = useRef();
  const sideRef = useRef();

  const view = resolveTemplate({ ...draft, id: draft.id || "draft", pages: draft.pages });
  const current = view.pages[page];
  const fields = draft.pages[page].fields;
  const customImage = !!draft.pages[page].image;
  const armed = selected && !fields[selected] ? selected : null;

  // Line detection for the page image being shown (used for click-to-snap).
  const src = current.image;
  useEffect(() => {
    let live = true;
    loadLineMasks(src).then((m) => live && setMasks((prev) => ({ ...prev, [src]: m })));
    return () => {
      live = false;
    };
  }, [src]);
  const mask = masks[src] || null;

  // Keep the picked field visible in the (scrollable) field list.
  useEffect(() => {
    // Scroll only the list itself: scrollIntoView would also move the whole
    // page, which shifts the canvas while the admin is clicking on it.
    const list = sideRef.current;
    const el = list && list.querySelector('button[aria-pressed="true"]');
    if (!el) return;
    const l = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < l.top) list.scrollTop -= l.top - r.top;
    else if (r.bottom > l.bottom) list.scrollTop += r.bottom - l.bottom;
  }, [selected]);

  const setBox = useCallback(
    (name, box) =>
      setDraft((d) => ({
        ...d,
        pages: {
          ...d.pages,
          [page]: { ...d.pages[page], fields: { ...d.pages[page].fields, [name]: box } },
        },
      })),
    [page]
  );
  const removeBox = (name) =>
    setDraft((d) => {
      const f = { ...d.pages[page].fields };
      delete f[name];
      return { ...d, pages: { ...d.pages, [page]: { ...d.pages[page], fields: f } } };
    });

  const setPageFields = (f, first) => {
    setDraft((d) => ({
      ...d,
      pages: { ...d.pages, [page]: { ...d.pages[page], fields: f } },
    }));
    setSelected(first);
  };
  const clearBoxes = () => setPageFields({}, SUGGESTED[page][0]);
  const resetBoxes = () =>
    setPageFields(clone(STANDARD_TEMPLATE.pages[page].fields), null);

  const nextUnplaced = (after, placedNow) => {
    const order = SUGGESTED[page];
    const start = Math.max(0, order.indexOf(after) + 1);
    const rest = [...order.slice(start), ...order.slice(0, start)];
    return rest.find((n) => n !== after && !fields[n] && n !== placedNow) || null;
  };

  const toPage = (e) => {
    const r = overlayRef.current.getBoundingClientRect();
    const s = r.width > 0 ? r.width / PAGE_W : 1;
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s };
  };

  const snapAt = (p) => {
    if (!mask) return clampBox({ x: p.x, y: p.y, w: 120, h: 14 });
    const sx = mask.w / PAGE_W;
    const sy = mask.h / PAGE_H;
    const c = cellAt(mask, p.x * sx, p.y * sy);
    return clampBox({ x: p.x, y: p.y, w: c.x1 / sx - 3 - p.x, h: c.y1 / sy - 2 - p.y });
  };

  // ---- pointer handling on the page ----
  const onCanvasDown = (e) => {
    if (!armed) {
      setSelected(null);
      return;
    }
    e.preventDefault();
    const p = toPage(e);
    drawRef.current = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    setDrawing(drawRef.current);
    setDrag({ mode: "draw" });
  };
  const onCanvasMove = (e) => {
    if (drag || !armed || !mask) return;
    const p = toPage(e);
    const sx = mask.w / PAGE_W;
    const sy = mask.h / PAGE_H;
    const c = cellAt(mask, p.x * sx, p.y * sy);
    setHover({ x: c.x0 / sx, y: c.y0 / sy, w: (c.x1 - c.x0) / sx, h: (c.y1 - c.y0) / sy });
  };
  const startMove = (e, name, mode) => {
    e.preventDefault();
    e.stopPropagation();
    setSelected(name);
    setHover(null);
    const p = toPage(e);
    setDrag({ mode, name, start: p, orig: { ...fields[name] } });
  };

  useEffect(() => {
    if (!drag) return undefined;
    const move = (e) => {
      const p = toPage(e);
      if (drag.mode === "draw") {
        drawRef.current = { ...drawRef.current, x1: p.x, y1: p.y };
        setDrawing(drawRef.current);
      } else if (drag.mode === "move") {
        setBox(
          drag.name,
          clampBox({
            ...drag.orig,
            x: drag.orig.x + p.x - drag.start.x,
            y: drag.orig.y + p.y - drag.start.y,
          })
        );
      } else if (drag.mode === "resize") {
        setBox(
          drag.name,
          clampBox({
            ...drag.orig,
            w: drag.orig.w + p.x - drag.start.x,
            h: drag.orig.h + p.y - drag.start.y,
          })
        );
      }
    };
    const up = (e) => {
      if (drag.mode === "draw") {
        const p = toPage(e);
        const r = drawRef.current || { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        const moved = Math.hypot(r.x1 - r.x0, r.y1 - r.y0) > 5;
        const box = moved
          ? clampBox({
              x: Math.min(r.x0, r.x1),
              y: Math.min(r.y0, r.y1),
              w: Math.abs(r.x1 - r.x0),
              h: Math.abs(r.y1 - r.y0),
            })
          : snapAt({ x: r.x0, y: r.y0 });
        drawRef.current = null;
        setDrawing(null);
        setBox(armed, box);
        setSelected(nextUnplaced(armed, armed) || armed);
      }
      setDrag(null);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag, armed, mask, page, fields]);

  const onKeyDown = (e) => {
    if (!selected || !fields[selected]) return;
    const step = e.shiftKey ? 10 : 1;
    const b = fields[selected];
    const moves = {
      ArrowLeft: { x: b.x - step },
      ArrowRight: { x: b.x + step },
      ArrowUp: { y: b.y - step },
      ArrowDown: { y: b.y + step },
    };
    if (moves[e.key]) {
      e.preventDefault();
      setBox(selected, clampBox({ ...b, ...moves[e.key] }));
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeBox(selected);
    }
  };

  // ---- scan upload ----
  const takeFile = async (file) => {
    if (!file) return;
    try {
      const { dataUrl, notA4 } = await compressImage(file);
      setDraft((d) => ({
        ...d,
        pages: { ...d.pages, [page]: { ...d.pages[page], image: dataUrl } },
      }));
      toast(
        notA4
          ? "Scan added. It is not A4-shaped, so it will be stretched to fit the page."
          : "Scan added. Adjust the boxes, or choose “Clear all boxes” to place them one by one."
      );
    } catch (err) {
      toast.error(err.message || "Could not use that image.");
    }
  };
  const useBuiltInScan = () =>
    setDraft((d) => {
      const { image, ...rest } = d.pages[page]; // eslint-disable-line no-unused-vars
      return { ...d, pages: { ...d.pages, [page]: rest } };
    });

  // ---- save / delete / switch ----
  const handleSave = async () => {
    const name = draft.name.trim();
    if (!name) {
      toast.error("Give this layout a name");
      return;
    }
    const pages = {};
    for (const k of PAGE_KEYS) {
      const p = draft.pages[k];
      if (p.image && Object.keys(p.fields).length === 0) {
        toast.error(`Place at least one field on the ${PAGE_TITLES[k]} first`);
        return;
      }
      pages[k] = {
        ...(p.image ? { image: p.image } : {}),
        fields: p.fields,
        statics: p.statics || [],
        ...(p.stamp ? { stamp: p.stamp } : {}),
        ...(p.signature ? { signature: p.signature } : {}),
        ...(p.approval ? { approval: p.approval } : {}),
      };
    }
    const id =
      draft.id ||
      `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "layout"}-${Date.now().toString(36)}`;
    const payload = {
      name,
      pages,
      updatedBy: user.email,
      updatedAt: new Date().toISOString(),
    };
    if (JSON.stringify(payload).length > 980000) {
      toast.error("These scans are too large to store together. Use a smaller image.");
      return;
    }
    setSaving(true);
    try {
      await saveTemplate(id, payload);
      setDraft((d) => ({ ...d, id, name }));
      toast("Layout saved");
    } catch (err) {
      toast.error("Could not save: " + (err.message || err));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft.id) return;
    if (!window.confirm(`Delete layout "${draft.name}"? B/Ls that use it will print with the Standard layout.`)) return;
    try {
      await deleteTemplate(draft.id);
      setDraft(newDraft());
      setSelected(null);
      toast("Layout deleted");
    } catch (err) {
      toast.error("Could not delete: " + (err.message || err));
    }
  };

  const choose = (id) => {
    setSelected(null);
    if (!id) setDraft(newDraft());
    else {
      const t = custom.find((c) => c.id === id);
      if (t) setDraft(draftFrom(t));
    }
  };

  const report = useCallback(
    (name, label) =>
      setTight((prev) => (!!prev[name] === !!label ? prev : { ...prev, [name]: !!label })),
    []
  );

  const placedCount = SUGGESTED[page].filter((n) => fields[n]).length;
  const others = PRINTED_FIELDS.filter((n) => !SUGGESTED[page].includes(n));
  const sel = selected && fields[selected] ? fields[selected] : null;

  const fieldRow = (name) => (
    <button
      key={name}
      type="button"
      onClick={() => setSelected(name)}
      aria-pressed={selected === name}
      className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm ${
        selected === name ? "bg-blue-100 font-semibold" : "hover:bg-slate-100"
      }`}
    >
      <span
        className={`inline-block h-2.5 w-2.5 rounded-full ${
          fields[name] ? "bg-emerald-500" : "border border-slate-400"
        }`}
        aria-label={fields[name] ? "placed" : "not placed"}
      />
      {labelOf(name)}
    </button>
  );

  return (
    <div className="text-slate-800">
      <header className="z-20 mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 shadow-sm">
        <h2 className="text-xl font-bold">B/L layouts</h2>
        <select
          aria-label="Layout"
          value={draft.id || ""}
          onChange={(e) => choose(e.target.value)}
          className={INPUT + " w-52"}
        >
          <option value="">New layout…</option>
          {custom.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <label htmlFor="layout-name" className="text-sm font-semibold">
          Name
        </label>
        <input
          id="layout-name"
          value={draft.name}
          onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
          className={INPUT + " w-52"}
          placeholder="e.g. 2026 letterhead"
        />
        <div className="ml-auto flex gap-2">
          {draft.id && (
            <button onClick={handleDelete} className={btn.danger}>
              Delete layout
            </button>
          )}
          <button
            onClick={handleSave}
            disabled={saving}
            className={`${btn.primary} px-6`}
          >
            Save layout
          </button>
        </div>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside
          ref={sideRef}
          className="space-y-3 lg:sticky lg:top-3 lg:max-h-[calc(100vh-24px)] lg:self-start lg:overflow-y-auto lg:pr-1"
        >
          <div className="flex rounded-md bg-slate-200 p-0.5" role="tablist">
            {PAGE_KEYS.map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={page === k}
                onClick={() => {
                  setPage(k);
                  setSelected(null);
                }}
                className={`${BTN} flex-1 ${page === k ? "bg-white shadow" : "text-slate-500"}`}
              >
                {PAGE_TITLES[k]}
              </button>
            ))}
          </div>

          <section className={`${card} p-3`}>
            <h3 className="mb-1 text-sm font-bold">1 · Scan of the form</h3>
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                takeFile(e.dataTransfer.files[0]);
              }}
              className="rounded-md border-2 border-dashed border-slate-300 p-3 text-center text-sm text-slate-500"
            >
              {customImage ? "Using your uploaded scan." : "Using the built-in scan."}
              <div className="mt-2 flex justify-center gap-2">
                <button type="button" onClick={() => fileRef.current.click()} className={btn.primary}>
                  Upload a scan
                </button>
                {customImage && (
                  <button type="button" onClick={useBuiltInScan} className={btn.secondary}>
                    Use built-in
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs">or drop a JPG / PNG here. A4 portrait works best.</p>
              <input
                ref={fileRef}
                data-testid="scan-input"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  takeFile(e.target.files[0]);
                  e.target.value = "";
                }}
              />
            </div>
          </section>

          <section className={`${card} p-3`}>
            <h3 className="mb-1 text-sm font-bold">
              2 · Place the fields{" "}
              <span className="font-normal text-slate-500">
                ({placedCount}/{SUGGESTED[page].length})
              </span>
            </h3>
            <p className="mb-2 text-xs text-slate-500">
              {armed ? (
                <>
                  Click inside the cell where <b>{labelOf(armed)}</b> should start printing. The box
                  fits itself to the cell. Drag to draw your own.
                </>
              ) : (
                <>Pick a field, then click on the page. Pick a placed field to move or resize it.</>
              )}
            </p>
            <div className="space-y-0.5">
              {SUGGESTED[page].map(fieldRow)}
            </div>
            <div className="mt-2 flex gap-3 text-xs">
              <button type="button" onClick={clearBoxes} className="font-semibold text-blue-700 hover:underline">
                Clear all boxes
              </button>
              <button type="button" onClick={resetBoxes} className="font-semibold text-slate-500 hover:underline">
                Reset to standard
              </button>
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-semibold text-slate-500">More fields</summary>
              <div className="mt-1 space-y-0.5">
                {others.map(fieldRow)}
              </div>
            </details>
          </section>

          {sel && (
            <section className={`${card} p-3`}>
              <h3 className="mb-2 text-sm font-bold">{labelOf(selected)}</h3>
              <div className="grid grid-cols-2 gap-2">
                {["x", "y", "w", "h"].map((k) => (
                  <label key={k} className="text-xs font-semibold text-slate-500">
                    {{ x: "Left", y: "Top", w: "Width", h: "Height" }[k]}
                    <input
                      type="number"
                      aria-label={{ x: "Left", y: "Top", w: "Width", h: "Height" }[k]}
                      value={sel[k]}
                      step="0.5"
                      onChange={(e) =>
                        setBox(selected, clampBox({ ...sel, [k]: Number(e.target.value) || 0 }))
                      }
                      className={"w-full " + INPUT}
                    />
                  </label>
                ))}
              </div>
              <button onClick={() => removeBox(selected)} className={`${btn.secondary} mt-2`}>
                Remove from this page
              </button>
              <p className="mt-2 text-xs text-slate-400">Arrow keys nudge by 1px (Shift = 10px).</p>
            </section>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={showSample} onChange={(e) => setShowSample(e.target.checked)} />
            Show sample text in the boxes
          </label>
        </aside>

        <main className="min-w-0">
          <div className={`${card} p-3`}>
            <ScaledBox>
              <div className="relative" style={{ width: PAGE_W, height: PAGE_H }}>
                <PrintPage
                  page={current}
                  values={showSample ? SAMPLE : {}}
                  typeText=""
                  report={report}
                />
                <div
                  ref={overlayRef}
                  data-testid="designer-canvas"
                  tabIndex={0}
                  onKeyDown={onKeyDown}
                  onMouseDown={onCanvasDown}
                  onMouseMove={onCanvasMove}
                  onMouseLeave={() => setHover(null)}
                  className="absolute inset-0 outline-none"
                  style={{ cursor: armed ? "crosshair" : "default" }}
                >
                  {armed && hover && (
                    <div
                      className="pointer-events-none absolute border-2 border-dashed border-emerald-500 bg-emerald-300/20"
                      style={{ left: hover.x, top: hover.y, width: hover.w, height: hover.h }}
                    />
                  )}
                  {Object.entries(fields).map(([name, b]) => {
                    const isSel = name === selected;
                    return (
                      <div
                        key={name}
                        data-box={name}
                        onMouseDown={(e) => startMove(e, name, "move")}
                        className={`absolute cursor-move border ${
                          tight[name]
                            ? "border-red-500 bg-red-300/20"
                            : isSel
                            ? "border-blue-600 bg-blue-300/20"
                            : "border-blue-400/70 bg-blue-200/10"
                        } ${isSel ? "border-2" : ""}`}
                        style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
                      >
                        {isSel && (
                          <>
                            <span className="pointer-events-none absolute -top-4 left-0 whitespace-nowrap rounded bg-blue-600 px-1 text-[10px] leading-4 text-white">
                              {labelOf(name)}
                            </span>
                            <span
                              data-handle={name}
                              onMouseDown={(e) => startMove(e, name, "resize")}
                              className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-white bg-blue-600"
                            />
                          </>
                        )}
                      </div>
                    );
                  })}
                  {drawing && (
                    <div
                      className="pointer-events-none absolute border-2 border-emerald-500 bg-emerald-300/30"
                      style={{
                        left: Math.min(drawing.x0, drawing.x1),
                        top: Math.min(drawing.y0, drawing.y1),
                        width: Math.abs(drawing.x1 - drawing.x0),
                        height: Math.abs(drawing.y1 - drawing.y0),
                      }}
                    />
                  )}
                </div>
              </div>
            </ScaledBox>
          </div>
          {Object.values(tight).some(Boolean) && (
            <p role="alert" className="mt-2 text-sm font-semibold text-red-700">
              Red boxes are too small for the sample text. Make them bigger.
            </p>
          )}
        </main>
      </div>
    </div>
  );
};

export default TemplateDesigner;
