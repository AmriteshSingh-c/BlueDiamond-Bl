import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { UserAuth } from "../../context/AuthContext";
import { useSignature } from "../../hooks/useSignature";
import { useStamp } from "../../hooks/useStamp";
import { removeSignature, removeStamp, saveSignature, saveStamp } from "../../services/settings";
import { PrintPage } from "../PagePreview/PagePreview";
import { STANDARD_TEMPLATE, paddedBox } from "../../templates/standard";
import {
  DEFAULTS,
  SLOT,
  STAMP_SLOT,
  clamp,
  encodeSignature,
  loadSource,
  renderSignature,
} from "../../utils/signatureImage";
import { btn, card, label } from "../ui";

// The part of the B/L page shown around the signature and stamp, and how much it is enlarged.
const VIEW = { x: 380, y: 880, w: 400, h: 190 };
const SCALE = 1.6;
const START = { ...DEFAULTS, clean: 40 }; // scans on white paper: clear the paper by default
const EMPTY = { source: null, opts: START, preview: null, error: "" };

const SLIDERS = [
  { key: "zoom", label: "Size", min: 0.2, max: 3, step: 0.01, show: (v) => `${Math.round(v * 100)}%` },
  { key: "dx", label: "Left / right", min: -1, max: 1, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
  { key: "dy", label: "Up / down", min: -1, max: 1, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
  { key: "rotate", label: "Rotate", min: -45, max: 45, step: 0.5, show: (v) => `${v}°` },
  { key: "clean", label: "Remove paper background", min: 0, max: 100, step: 1, show: (v) => `${Math.round(v)}` },
];

const KINDS = {
  signature: {
    title: "Signature",
    slot: SLOT,
    save: saveSignature,
    remove: removeSignature,
    removeLabel: "Remove saved signature",
    savedToast: "Signature saved. Approved B/Ls now print it.",
  },
  stamp: {
    title: "Stamp",
    slot: STAMP_SLOT,
    save: saveStamp,
    remove: removeStamp,
    removeLabel: "Use the built-in Approved stamp",
    savedToast: "Stamp saved. Approved B/Ls now print it.",
  },
};

// Admin only: upload the signature and the stamp, then fit each one on a live preview of the
// real B/L page. They can be moved over each other (overlapped); where a picture has no ink
// it is see-through. The adjustments are baked into the stored pictures, so every B/L prints
// exactly what is previewed here.
const SignatureManager = () => {
  const { user } = UserAuth();
  const stored = { signature: useSignature(), stamp: useStamp() };
  const [active, setActive] = useState("signature");
  const [drafts, setDrafts] = useState({ signature: EMPTY, stamp: EMPTY });
  const [busy, setBusy] = useState(false);
  const drag = useRef(null);

  const kind = KINDS[active];
  const draft = drafts[active];
  const patch = useCallback(
    (k, change) => setDrafts((d) => ({ ...d, [k]: { ...d[k], ...(typeof change === "function" ? change(d[k]) : change) } })),
    []
  );

  // Redraw a preview whenever its picture or an adjustment changes.
  useEffect(() => {
    Object.keys(KINDS).forEach((k) => {
      const d = drafts[k];
      if (!d.source) return;
      if (d.drawn && d.drawn.source === d.source && d.drawn.opts === d.opts) return;
      try {
        const url = renderSignature(d.source, d.opts, 2, KINDS[k].slot).toDataURL("image/png");
        setDrafts((all) => ({
          ...all,
          [k]: { ...all[k], preview: url, drawn: { source: d.source, opts: d.opts } },
        }));
      } catch (e) {
        patch(k, { error: e.message || "Could not draw the picture." });
      }
    });
  }, [drafts, patch]);

  const choose = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const k = active;
    patch(k, { error: "" });
    try {
      const canvas = await loadSource(file);
      patch(k, { source: canvas, opts: START, preview: null, drawn: null, error: "" });
    } catch (err) {
      patch(k, { error: err.message || "Could not use that image." });
    }
  };

  const setOpt = (key, value) => patch(active, (d) => ({ opts: { ...d.opts, [key]: value } }));

  const save = async () => {
    const k = active;
    setBusy(true);
    try {
      await KINDS[k].save(encodeSignature(drafts[k].source, drafts[k].opts, KINDS[k].slot), user.email);
      toast.success(KINDS[k].savedToast);
      patch(k, { ...EMPTY });
    } catch (err) {
      patch(k, { error: err.message || "Could not save." });
      toast.error("Could not save: " + (err.message || err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const k = active;
    if (!window.confirm(`${KINDS[k].removeLabel}? Approved B/Ls will ${k === "stamp" ? "print the built-in red Approved stamp" : "print without a signature"}.`)) return;
    setBusy(true);
    try {
      await KINDS[k].remove();
      toast.success(k === "stamp" ? "Using the built-in Approved stamp." : "Signature removed.");
    } catch (err) {
      patch(k, { error: err.message || "Could not remove." });
      toast.error("Could not remove: " + (err.message || err));
    } finally {
      setBusy(false);
    }
  };

  // Drag the active picture on the page to move it.
  const onDown = (e) => {
    if (!draft.source) return;
    drag.current = { x: e.clientX, y: e.clientY, dx: draft.opts.dx, dy: draft.opts.dy, kind: active };
    if (e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (err) {
        /* pointer capture is optional */
      }
    }
  };
  const onMove = useCallback(
    (e) => {
      const d = drag.current;
      if (!d) return;
      const slot = KINDS[d.kind].slot;
      const ddx = (e.clientX - d.x) / (slot.w * SCALE);
      const ddy = (e.clientY - d.y) / (slot.h * SCALE);
      patch(d.kind, (cur) => ({ opts: { ...cur.opts, dx: clamp(d.dx + ddx, -1, 1), dy: clamp(d.dy + ddy, -1, 1) } }));
    },
    [patch]
  );
  const onUp = () => {
    drag.current = null;
  };

  // What the page shows: a picture being edited wins over the saved one.
  const shown = {
    signature: drafts.signature.source ? drafts.signature.preview : stored.signature,
    stamp: drafts.stamp.source ? drafts.stamp.preview : stored.stamp,
  };
  const editing = !!draft.source;
  const heading = editing
    ? `${kind.title} preview (not saved yet)`
    : stored[active]
    ? `Current ${kind.title.toLowerCase()}`
    : active === "stamp"
    ? "Using the built-in Approved stamp"
    : "No signature saved yet";

  return (
    <section className="space-y-5" aria-label="Signature and stamp">
      <div className={`${card} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Approval signature and stamp</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Upload a picture of the signature and of the stamp, then drag each one on the page or use the
              sliders. Move the stamp over the signature if you want them to overlap. What you see here is what
              an approved B/L prints; staff can still switch either one off on their own copy.
            </p>
          </div>
          <label className={`${btn.primary} cursor-pointer`}>
            {stored[active] || editing ? `Upload a new ${kind.title.toLowerCase()}` : `Upload ${kind.title.toLowerCase()}`}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label={`${kind.title} picture`}
              className="sr-only"
              onChange={choose}
            />
          </label>
        </div>

        <div className="mt-4 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Which picture to adjust">
          {Object.entries(KINDS).map(([k, v]) => (
            <button
              key={k}
              type="button"
              aria-pressed={active === k}
              onClick={() => setActive(k)}
              className={`rounded-md px-4 py-1.5 text-sm font-semibold transition-colors ${
                active === k ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {v.title}
              {drafts[k].source ? " •" : ""}
            </button>
          ))}
        </div>

        {draft.error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {draft.error}
          </p>
        )}

        <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{heading}</p>
            <div className="overflow-x-auto">
              <div
                data-testid="signature-stage"
                className="relative overflow-hidden rounded-lg border border-slate-300 bg-white"
                style={{ width: VIEW.w * SCALE, height: VIEW.h * SCALE }}
              >
                <div
                  style={{
                    width: VIEW.w,
                    height: VIEW.h,
                    transform: `scale(${SCALE})`,
                    transformOrigin: "0 0",
                    position: "relative",
                    overflow: "hidden",
                  }}
                >
                  <div style={{ position: "absolute", left: -VIEW.x, top: -VIEW.y }}>
                    <PrintPage
                      page={STANDARD_TEMPLATE.pages.bl}
                      values={{}}
                      signed
                      showStamp
                      showSignature
                      signatureSrc={shown.signature}
                      stampSrc={shown.stamp}
                    />
                  </div>
                </div>
                {Object.entries(KINDS).map(([k, v]) => {
                  const isActive = k === active;
                  const area = paddedBox(v.slot);
                  return (
                    <React.Fragment key={k}>
                      {/* the slot itself, and (for the active picture) the area it can be moved in */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute rounded border-2 border-dashed ${
                          isActive ? "border-blue-500" : "border-slate-400/70"
                        }`}
                        style={{
                          left: (v.slot.x - VIEW.x) * SCALE,
                          top: (v.slot.y - VIEW.y) * SCALE,
                          width: v.slot.w * SCALE,
                          height: v.slot.h * SCALE,
                        }}
                      />
                      <div
                        data-testid={`${k}-slot`}
                        onPointerDown={isActive ? onDown : undefined}
                        onPointerMove={isActive ? onMove : undefined}
                        onPointerUp={isActive ? onUp : undefined}
                        onPointerCancel={isActive ? onUp : undefined}
                        className={`absolute ${isActive && editing ? "cursor-move rounded border border-dotted border-blue-300" : ""}`}
                        style={{
                          left: (area.x - VIEW.x) * SCALE,
                          top: (area.y - VIEW.y) * SCALE,
                          width: area.w * SCALE,
                          height: area.h * SCALE,
                          touchAction: "none",
                          pointerEvents: isActive && editing ? "auto" : "none",
                          zIndex: isActive ? 2 : 1,
                        }}
                        title={isActive && editing ? `Drag to move the ${v.title.toLowerCase()}` : undefined}
                      />
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Dashed boxes: the signature area and the stamp area of the form (the blue one is the picture you are
              adjusting). A picture can be moved a little beyond its box, so the two can overlap.
            </p>
          </div>

          <div className="space-y-4">
            {editing ? (
              <>
                {SLIDERS.map((s) => (
                  <div key={s.key}>
                    <label htmlFor={`sig-${s.key}`} className={`${label} flex justify-between`}>
                      <span>{s.label}</span>
                      <span className="font-normal text-slate-500">{s.show(draft.opts[s.key])}</span>
                    </label>
                    <input
                      id={`sig-${s.key}`}
                      type="range"
                      className="w-full"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={draft.opts[s.key]}
                      onChange={(e) => setOpt(s.key, Number(e.target.value))}
                    />
                  </div>
                ))}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={save} disabled={busy} className={btn.success}>
                    {busy ? "Saving…" : `Save ${kind.title.toLowerCase()}`}
                  </button>
                  <button type="button" onClick={() => patch(active, { opts: START, drawn: null })} className={btn.secondary}>
                    Reset
                  </button>
                  <button type="button" onClick={() => patch(active, { ...EMPTY })} className={btn.ghost}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm text-slate-500">
                  Choose a picture to start. A photo or scan on plain white paper works best; the paper is cleared
                  automatically and you can fine-tune it with the sliders.
                </p>
                {stored[active] && (
                  <button type="button" onClick={remove} disabled={busy} className={btn.danger}>
                    {kind.removeLabel}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default SignatureManager;
