import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FIELD_META } from "../../templates/fields";
import { PAGE_H, PAGE_W, paddedBox } from "../../templates/standard";
import { isSigned } from "../../utils/jobs";

const boxStyle = (b) => ({ left: b.x, top: b.y, width: b.w, height: b.h });

const BASE_FONT = 10;
const MIN_FONT = 7;

// Prints `text` inside its box. If the text is too big it shrinks the font
// (down to MIN_FONT) until it fits; if it still does not fit it is reported
// through `report(key, label | null)` so the editor can warn before printing.
function FitText({ name, box, multi, text, report }) {
  const ref = useRef();
  const [size, setSize] = useState(BASE_FONT);
  const label = (FIELD_META[name] && FIELD_META[name].label) || name;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fits = () =>
      el.scrollWidth <= el.clientWidth + 0.5 &&
      el.scrollHeight <= el.clientHeight + 0.5;
    let s = BASE_FONT;
    el.style.fontSize = s + "px";
    while (!fits() && s > MIN_FONT) {
      s -= 0.5;
      el.style.fontSize = s + "px";
    }
    setSize(s);
    if (report) report(name, fits() ? null : label);
  }, [text, box.w, box.h, multi, name, label, report]);

  useEffect(
    () => () => {
      if (report) report(name, null);
    },
    [name, report]
  );

  return (
    <div
      ref={ref}
      data-field={name}
      className="absolute"
      style={{
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        fontSize: size,
        lineHeight: 1.15,
        whiteSpace: multi ? "pre-wrap" : "pre",
        overflowWrap: multi ? "anywhere" : "normal",
        textAlign: "left",
      }}
    >
      {text}
    </div>
  );
}

// The printed page. Only this element is sent to the printer, so nothing
// interactive (highlights, click targets) may live inside it.
//   signed         the B/L is approved: the red "Approved" stamp and the signature may print
//   showStamp /    the person's "Hide stamp" / "Hide sign" choices for an approved B/L
//   showSignature
//   pageNo/pageTotal  fill "{n}" / "{total}" in the layout's static texts ("PAGE 2 OF 3")
export const PrintPage = React.forwardRef(
  (
    {
      page,
      values = {},
      hidden = false,
      typeText = "",
      signed = false,
      showSignature = true,
      showStamp = true,
      signatureSrc = null,
      stampSrc = null,
      pageNo = 1,
      pageTotal = 1,
      report,
    },
    ref
  ) => {
    // The white stamp box hides the pre-printed "NON-NEGOTIABLE". It is only
    // drawn when a Draft/Original stamp replaces it (or the form is hidden).
    const stamp =
      page.stamp && (hidden || typeText === "bl" || typeText === "original")
        ? page.stamp
        : null;
    return (
      <div
        ref={ref}
        className="relative font-bold flex-shrink-0 bg-white"
        style={{ width: "21cm", height: "29.7cm", fontSize: BASE_FONT }}
      >
        <img
          src={page.image}
          className="w-full h-full"
          alt="Form background"
          hidden={hidden}
        />
        {stamp && (
          <div
            className="absolute text-center"
            style={{
              left: stamp.x,
              top: stamp.y,
              width: stamp.w,
              height: stamp.h,
              fontSize: 15,
              lineHeight: "18px",
              background: "#fff",
              color: !hidden && typeText === "original" ? "#ef4444" : undefined,
            }}
          >
            {!hidden && typeText === "bl" && "BL DRAFT"}
            {!hidden && typeText === "original" && "ORIGINAL"}
          </div>
        )}
        {Object.entries(page.fields || {}).map(([name, box]) => (
          <FitText
            key={name}
            name={name}
            box={box}
            multi={!!(FIELD_META[name] && FIELD_META[name].multi)}
            text={values[name]}
            report={report}
          />
        ))}
        {(page.statics || []).map((st, i) => (
          <div
            key={i}
            className="absolute"
            style={{ left: st.x, top: st.y, lineHeight: 1.15 }}
          >
            {String(st.text).replace("{n}", pageNo).replace("{total}", pageTotal)}
          </div>
        ))}
        {signed && showStamp && page.approval && !stampSrc && (
          <div
            className="absolute flex items-center justify-center font-black uppercase"
            style={{
              left: page.approval.x,
              top: page.approval.y,
              width: page.approval.w,
              height: page.approval.h,
              transform: "rotate(-12deg)",
              border: "3px solid rgba(239,68,68,0.75)",
              color: "rgba(239,68,68,0.75)",
              background: "rgba(255,255,255,0.75)",
              fontSize: 20,
              letterSpacing: "0.18em",
            }}
          >
            Approved
          </div>
        )}
        {/* The admin's own stamp picture replaces the built-in red "Approved" box. It and the
            signature are drawn on areas a little bigger than their slots (see SIGN_PAD) so the
            admin can overlap them; both multiply, so whichever is underneath shows through. */}
        {signed && showStamp && page.approval && stampSrc && (
          <img
            src={stampSrc}
            alt="approval stamp"
            className="absolute"
            style={{ ...boxStyle(paddedBox(page.approval)), objectFit: "contain", mixBlendMode: "multiply" }}
          />
        )}
        {signed && showSignature && signatureSrc && page.signature && (
          <img
            src={signatureSrc}
            alt="approval signature"
            className="absolute"
            style={{ ...boxStyle(paddedBox(page.signature)), objectFit: "contain", mixBlendMode: "multiply" }}
          />
        )}
      </div>
    );
  }
);

// Clickable / highlighting layer drawn on top of the page (never printed).
export function PageOverlay({ page, activeField, onPick }) {
  return (
    <div className="absolute inset-0" style={{ pointerEvents: onPick ? "auto" : "none" }}>
      {Object.entries(page.fields || {}).map(([name, box]) => {
        const active = name === activeField;
        const label = (FIELD_META[name] && FIELD_META[name].label) || name;
        return (
          <div
            key={name}
            role={onPick ? "button" : undefined}
            aria-label={onPick ? `Edit ${label}` : undefined}
            data-overlay={name}
            data-active={active || undefined}
            title={label}
            onClick={onPick ? () => onPick(name) : undefined}
            className={
              "absolute transition-colors " +
              (active
                ? "bg-blue-500/15 ring-2 ring-blue-600"
                : onPick
                ? "hover:bg-blue-500/10 hover:ring-1 hover:ring-blue-400 cursor-pointer"
                : "")
            }
            style={{ left: box.x - 2, top: box.y - 2, width: box.w + 4, height: box.h + 4 }}
          />
        );
      })}
    </div>
  );
}

// Shrinks a full-size page to fit the width of its container (preview only).
export function ScaledBox({ children, maxScale = 1, pages = 1 }) {
  const outer = useRef();
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 0) setScale(Math.min(maxScale, w / PAGE_W));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxScale]);
  return (
    <div ref={outer} style={{ width: "100%" }}>
      <div style={{ width: PAGE_W * scale, height: PAGE_H * pages * scale, overflow: "hidden" }}>
        <div
          style={{
            width: PAGE_W,
            height: PAGE_H * pages,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

// One page with its click-to-edit overlay. printRef -> the element to send to the printer.
export const PageSurface = React.forwardRef(
  (
    {
      page,
      values,
      hidden,
      typeText,
      signed,
      showSignature,
      showStamp,
      signatureSrc,
      stampSrc,
      report,
      activeField,
      onPick,
      scaled = true,
    },
    ref
  ) => {
    const inner = (
      <div className="relative" style={{ width: PAGE_W, height: PAGE_H }}>
        <PrintPage
          ref={ref}
          page={page}
          values={values}
          hidden={hidden}
          typeText={typeText}
          signed={signed}
          showSignature={showSignature}
          showStamp={showStamp}
          signatureSrc={signatureSrc}
          stampSrc={stampSrc}
          report={report}
        />
        <PageOverlay page={page} activeField={activeField} onPick={onPick} />
      </div>
    );
    return scaled ? <ScaledBox>{inner}</ScaledBox> : inner;
  }
);

// ---- attached sheets -------------------------------------------------------
// A B/L can have several attached sheets; each prints on its own page ("PAGE n OF N").
export const sheetsOf = (job) =>
  Array.isArray(job.attachedSheets) && job.attachedSheets.length
    ? job.attachedSheets
    : [{ id: 1, marks: job.attachedSheetMarks || "", description: job.attachedSheetDescription || "" }];

export const sheetValues = (job, sheet) => ({
  MTDNo: job.MTDNo,
  PortOfLoading: job.PortOfLoading,
  PortOfDischarge: job.PortOfDischarge,
  attachedSheetMarks: sheet.marks,
  attachedSheetDescription: sheet.description,
});

// All attached sheets stacked, one printable element (page breaks between sheets).
// `onPick(fieldName, sheetIndex)` makes the page click-to-edit; `report(key, label)` receives
// overflow reports keyed "attached-<n>:<field>".
export const AttachedPages = React.forwardRef(
  (
    {
      page,
      job,
      sheets,
      hidden,
      signed,
      showSignature,
      showStamp,
      signatureSrc,
      stampSrc,
      report,
      activeField,
      activeSheet,
      onPick,
      scaled = true,
    },
    ref
  ) => {
    const list = sheets || sheetsOf(job);
    const reporters = React.useRef({});
    const reportFor = (i) =>
      report
        ? (reporters.current[i] =
            reporters.current[i] || ((key, label) => report(`attached-${i}:${key}`, label)))
        : undefined;
    const body = (
      // The printable element (ref) holds only the sheets; the click/highlight overlays are
      // a sibling layer so they can never reach the printer.
      <div className="relative" style={{ width: PAGE_W }}>
        <div ref={ref} style={{ width: PAGE_W }}>
          {list.map((sheet, i) => (
            <div
              key={sheet.id}
              data-sheet={i}
              className="relative"
              style={{
                width: PAGE_W,
                height: PAGE_H,
                pageBreakAfter: i < list.length - 1 ? "always" : "auto",
                breakAfter: i < list.length - 1 ? "page" : "auto",
              }}
            >
              <PrintPage
                page={page}
                values={sheetValues(job, sheet)}
                hidden={hidden}
                signed={signed}
                showSignature={showSignature}
                showStamp={showStamp}
                signatureSrc={signatureSrc}
          stampSrc={stampSrc}
                pageNo={i + 1}
                pageTotal={list.length}
                report={reportFor(i)}
              />
            </div>
          ))}
        </div>
        {list.map((sheet, i) => (
          <div
            key={sheet.id}
            data-sheet-overlay={i}
            className="absolute left-0"
            style={{ top: i * PAGE_H, width: PAGE_W, height: PAGE_H, pointerEvents: "none" }}
          >
            <PageOverlay
              page={page}
              activeField={activeSheet === i ? activeField : null}
              onPick={onPick ? (name) => onPick(name, i) : undefined}
            />
          </div>
        ))}
      </div>
    );
    return scaled ? <ScaledBox pages={list.length}>{body}</ScaledBox> : body;
  }
);

// Everything one B/L prints: the B/L page, then its attached sheets (admin preview and printing).
export const JobPages = React.forwardRef(
  ({ job, template, signatureSrc, stampSrc, hidden = false }, ref) => {
    const signed = isSigned(job);
    const showSignature = job.showSignature !== false;
    const showStamp = job.showStamp !== false;
    const sheets = sheetsOf(job);
    return (
      <div ref={ref} className="w-fit">
        <div style={{ pageBreakAfter: "always", breakAfter: "page" }}>
          <PrintPage
            page={template.pages.bl}
            values={job}
            hidden={hidden}
            typeText={job.typeText}
            signed={signed}
            showSignature={showSignature}
            showStamp={showStamp}
            signatureSrc={signatureSrc}
          stampSrc={stampSrc}
          />
        </div>
        {sheets.map((sheet, i) => (
          <div
            key={sheet.id}
            style={{
              pageBreakAfter: i < sheets.length - 1 ? "always" : "auto",
              breakAfter: i < sheets.length - 1 ? "page" : "auto",
            }}
          >
            <PrintPage
              page={template.pages.attached}
              values={sheetValues(job, sheet)}
              hidden={hidden}
              signed={signed}
              showSignature={showSignature}
              showStamp={showStamp}
              signatureSrc={signatureSrc}
          stampSrc={stampSrc}
              pageNo={i + 1}
              pageTotal={sheets.length}
            />
          </div>
        ))}
      </div>
    );
  }
);
