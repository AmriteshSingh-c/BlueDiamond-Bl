import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "react-toastify";
import { UserAuth } from "../../context/AuthContext";
import { useSignature } from "../../hooks/useSignature";
import { saveSignature } from "../../services/settings";
import { PrintPage } from "../PagePreview/PagePreview";
import { STANDARD_TEMPLATE } from "../../templates/standard";
import { DEFAULTS, SLOT, clamp, encodeSignature, loadSource, renderSignature } from "../../utils/signatureImage";
import { btn, card, label } from "../ui";

// The part of the B/L page shown around the signature slot, and how much it is enlarged.
const VIEW = { x: 380, y: 880, w: 400, h: 190 };
const SCALE = 1.6;

const SLIDERS = [
  { key: "zoom", label: "Size", min: 0.2, max: 3, step: 0.01, show: (v) => `${Math.round(v * 100)}%` },
  { key: "dx", label: "Left / right", min: -0.6, max: 0.6, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
  { key: "dy", label: "Up / down", min: -0.6, max: 0.6, step: 0.005, show: (v) => `${Math.round(v * 100)}` },
  { key: "rotate", label: "Rotate", min: -45, max: 45, step: 0.5, show: (v) => `${v}°` },
  { key: "clean", label: "Remove paper background", min: 0, max: 100, step: 1, show: (v) => `${Math.round(v)}` },
];

// Admin only: upload a new signature picture, then fit it into the signature slot while
// watching it on the real B/L page (with the Approved stamp). The adjustments are baked
// into the stored image, so every B/L prints exactly what is previewed here.
const SignatureManager = () => {
  const { user } = UserAuth();
  const stored = useSignature();
  const [source, setSource] = useState(null); // the uploaded picture, as a canvas
  const [opts, setOpts] = useState(DEFAULTS);
  const [preview, setPreview] = useState(null); // data URL drawn on the page
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const drag = useRef(null);

  // Redraw the preview whenever the picture or an adjustment changes.
  useEffect(() => {
    if (!source) return setPreview(null);
    try {
      setPreview(renderSignature(source, opts, 2).toDataURL("image/png"));
    } catch (e) {
      setError(e.message || "Could not draw the signature.");
    }
  }, [source, opts]);

  const choose = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setError("");
    try {
      const canvas = await loadSource(file);
      setSource(canvas);
      setOpts({ ...DEFAULTS, clean: 40 }); // scans on white paper: clear the paper by default
    } catch (err) {
      setError(err.message || "Could not use that image.");
    }
  };

  const set = (key, value) => setOpts((o) => ({ ...o, [key]: value }));

  const save = async () => {
    setBusy(true);
    try {
      await saveSignature(encodeSignature(source, opts), user.email);
      toast.success("Signature saved. Approved B/Ls now print it.");
      setSource(null);
      setOpts(DEFAULTS);
    } catch (err) {
      setError(err.message || "Could not save the signature.");
      toast.error("Could not save: " + (err.message || err));
    } finally {
      setBusy(false);
    }
  };

  // Drag the signature on the page to move it.
  const onDown = (e) => {
    if (!source) return;
    drag.current = { x: e.clientX, y: e.clientY, dx: opts.dx, dy: opts.dy };
    if (e.currentTarget.setPointerCapture) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch (err) {
        /* pointer capture is optional */
      }
    }
  };
  const onMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    const ddx = (e.clientX - d.x) / (SLOT.w * SCALE);
    const ddy = (e.clientY - d.y) / (SLOT.h * SCALE);
    setOpts((o) => ({ ...o, dx: clamp(d.dx + ddx, -0.6, 0.6), dy: clamp(d.dy + ddy, -0.6, 0.6) }));
  }, []);
  const onUp = () => {
    drag.current = null;
  };

  const shown = source ? preview : stored;

  return (
    <section className="space-y-5" aria-label="Signature">
      <div className={`${card} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Approval signature</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Upload a picture of the signature, then drag it on the page or use the sliders to fit it in the
              signature box. What you see here is what an approved B/L prints.
            </p>
          </div>
          <label className={`${btn.primary} cursor-pointer`}>
            {stored || source ? "Upload a new signature" : "Upload signature"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label="Signature picture"
              className="sr-only"
              onChange={choose}
            />
          </label>
        </div>

        {error && (
          <p role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {error}
          </p>
        )}

        <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              {source ? "Preview (not saved yet)" : stored ? "Current signature" : "No signature saved yet"}
            </p>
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
                      signatureSrc={shown}
                    />
                  </div>
                </div>
                <div
                  data-testid="signature-slot"
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  className={`absolute rounded border-2 border-dashed border-blue-500 ${
                    source ? "cursor-move bg-blue-500/5" : ""
                  }`}
                  style={{
                    left: (SLOT.x - VIEW.x) * SCALE,
                    top: (SLOT.y - VIEW.y) * SCALE,
                    width: SLOT.w * SCALE,
                    height: SLOT.h * SCALE,
                    touchAction: "none",
                  }}
                  title={source ? "Drag to move the signature" : "Signature box"}
                />
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              The dashed box is the signature area of the form. Anything outside it is cut off.
            </p>
          </div>

          <div className="space-y-4">
            {source ? (
              <>
                {SLIDERS.map((s) => (
                  <div key={s.key}>
                    <label htmlFor={`sig-${s.key}`} className={`${label} flex justify-between`}>
                      <span>{s.label}</span>
                      <span className="font-normal text-slate-500">{s.show(opts[s.key])}</span>
                    </label>
                    <input
                      id={`sig-${s.key}`}
                      type="range"
                      className="w-full"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={opts[s.key]}
                      onChange={(e) => set(s.key, Number(e.target.value))}
                    />
                  </div>
                ))}
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" onClick={save} disabled={busy} className={btn.success}>
                    {busy ? "Saving…" : "Save signature"}
                  </button>
                  <button type="button" onClick={() => setOpts({ ...DEFAULTS, clean: 40 })} className={btn.secondary}>
                    Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSource(null);
                      setError("");
                    }}
                    className={btn.ghost}
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-slate-500">
                Choose a picture to start. A photo or scan of the signature on plain white paper works best; the
                paper is cleared automatically and you can fine-tune it with the sliders.
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default SignatureManager;
