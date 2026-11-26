import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useReactToPrint } from "react-to-print";
import { UserAuth } from "../../context/AuthContext";
import { ToastContainer, toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import { AttachedPages, PageSurface, sheetsOf } from "../PagePreview/PagePreview";
import { useTemplates } from "../../hooks/useTemplates";
import { useSignature } from "../../hooks/useSignature";
import { useStamp } from "../../hooks/useStamp";
import {
  EMPTY_FORM,
  FIELDS,
  FIELD_META,
  PARTY_KEYS,
  PRINTED_FIELDS,
  SECTIONS,
} from "../../templates/fields";
import { PAGE_TITLES } from "../../templates/standard";
import { AppError, messageOf } from "../../services/errors";
import { findOwnJob, saveJob, searchOwnJobs, subscribeJob } from "../../services/jobs";
import {
  laneIdFor,
  loadLane,
  loadParties,
  recordLane,
  recordParties,
  suggestFromLane,
  suggestParties,
} from "../../services/suggestions";
import { isSigned, normJob, PRINT_PAGE_STYLE } from "../../utils/jobs";

const INPUT =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200";
const SEG = "rounded-md px-3 py-1.5 text-sm font-semibold transition-colors";
const BLANK_SHEET = () => ({ id: Date.now() + Math.random(), marks: "", description: "" });
const lines = (text) => String(text || "").split(/\r?\n/);

// One labelled input / textarea. The label is linked to the control. Suggestions
// (already filtered by the parent) drop down while the field has focus.
const Field = ({ id, name, label, hint, multi, rows, value, onChange, onFocus, onBlur, suggestions = [], onPick }) => {
  const common = {
    id,
    value,
    className: INPUT,
    onChange: (e) => onChange(name, e.target.value),
    onFocus: () => onFocus(name),
    onBlur: () => onBlur(name),
    autoComplete: "off",
  };
  return (
    <div className={`relative ${multi ? "sm:col-span-2" : ""}`}>
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-slate-600">
        {label}
      </label>
      {multi ? (
        <textarea rows={rows || Math.min(multi, 5)} {...common} className={INPUT + " resize-y"} />
      ) : (
        <input type="text" {...common} />
      )}
      {suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label={`Suggestions for ${label}`}
          className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {suggestions.map((s) => (
            <li
              key={s.value}
              role="option"
              aria-selected="false"
              // mousedown (not click) so the field keeps focus and the list does not vanish first
              onMouseDown={(e) => {
                e.preventDefault();
                onPick(name, s.value);
              }}
              className="cursor-pointer px-3 py-1.5 text-sm hover:bg-blue-50"
            >
              <span className="block font-medium text-slate-800">{s.label}</span>
              {s.sub && <span className="block truncate text-xs text-slate-500">{s.sub}</span>}
            </li>
          ))}
        </ul>
      )}
      {hint && <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
};

const STAMPS = [
  { value: "", label: "As printed", title: "Leave the pre-printed NON-NEGOTIABLE as it is" },
  { value: "bl", label: "Bl Draft", title: "Cover it with BL DRAFT" },
  { value: "original", label: "Original", title: "Cover it with ORIGINAL" },
];

// The form sections, without the attached-sheets section (it has its own card with several sheets).
const FORM_SECTIONS = SECTIONS.filter((s) => s.id !== "attached");

export const EditComponent = ({ selectedJobNo }) => {
  const { user } = UserAuth();
  const { templates, get: getTemplate } = useTemplates();
  const signatureSrc = useSignature();
  const stampSrc = useStamp();
  const [form, setForm] = useState(EMPTY_FORM);
  const [attachedSheets, setAttachedSheets] = useState([{ id: 1, marks: "", description: "" }]);
  const [typeText, setTypeText] = useState("");
  const [templateId, setTemplateId] = useState("standard");
  const [hidden, setHidden] = useState(false);
  const [showSignature, setShowSignature] = useState(true);
  const [showStamp, setShowStamp] = useState(true);
  const [text, setText] = useState("New");
  const [SearchText, setSearchText] = useState("");
  const [results, setResults] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [loadedId, setLoadedId] = useState(null);
  const [loadedDoc, setLoadedDoc] = useState(null);
  const [lane, setLane] = useState({});
  const [parties, setParties] = useState([]);
  const [focused, setFocused] = useState(null);
  const [overflow, setOverflow] = useState({});
  const [activeField, setActiveField] = useState(null);
  const [activeSheet, setActiveSheet] = useState(0);
  const [tab, setTab] = useState("bl");

  const template = getTemplate(templateId);
  const blRef = useRef();
  const attachedRef = useRef();
  const previewRef = useRef();

  const handlePrint = useReactToPrint({ content: () => blRef.current, pageStyle: PRINT_PAGE_STYLE });
  const handlePrintAttached = useReactToPrint({
    content: () => attachedRef.current,
    pageStyle: PRINT_PAGE_STYLE,
  });

  const setField = useCallback((name, value) => setForm((prev) => ({ ...prev, [name]: value })), []);

  // ---------------------------------------------------------------- attached sheets
  const addAttachedSheet = () => {
    // keep every sheet that is already there (even a blank one) and add one more
    setAttachedSheets((prev) => [...(prev.length ? prev : [BLANK_SHEET()]), BLANK_SHEET()]);
  };
  const updateAttachedSheet = (sheetId, field, value) =>
    setAttachedSheets((prev) => prev.map((s) => (s.id === sheetId ? { ...s, [field]: value } : s)));
  const removeAttachedSheet = (sheetId) =>
    setAttachedSheets((prev) => (prev.length > 1 ? prev.filter((s) => s.id !== sheetId) : prev));

  // -------------------------------------------- the opened B/L stays live (e.g. it gets approved)
  useEffect(() => {
    setLoadedDoc(null);
    if (!loadedId) return undefined;
    return subscribeJob(loadedId, setLoadedDoc, (err) =>
      console.error("Could not watch the B/L:", err.message)
    );
  }, [loadedId]);

  // -------------------------------------------- search: only this person's own B/Ls are asked for
  useEffect(() => {
    const q = SearchText.trim();
    if (!q || !user?.uid) {
      setResults([]);
      return undefined;
    }
    let live = true;
    const t = setTimeout(() => {
      searchOwnJobs(user.uid, q)
        .then((r) => live && setResults(r))
        .catch(() => live && setResults([]));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [SearchText, user?.uid]);

  // -------------------------------------------- suggestions
  useEffect(() => {
    if (!user?.uid) return undefined;
    let live = true;
    loadParties(user.uid)
      .then((p) => live && setParties(p))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [user?.uid]);

  // History for THIS consignor + consignee pair only. It is cleared the moment the pair changes, so
  // nothing from a previous pair can show up under a new one.
  const laneId = laneIdFor(form.Consignor, form.Consignee);
  useEffect(() => {
    setLane({});
    if (!laneId || !user?.uid) return undefined;
    let live = true;
    const t = setTimeout(() => {
      loadLane(user.uid, laneId)
        .then((f) => live && setLane(f))
        .catch(() => {});
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [laneId, user?.uid]);

  const suggestionsFor = (name) => {
    if (focused !== name) return [];
    if (PARTY_KEYS.includes(name)) {
      return suggestParties(parties, form[name]).map((p) => ({
        value: p.text,
        label: p.name,
        sub: lines(p.text).slice(1, 3).join(", "),
      }));
    }
    if (!FIELD_META[name] || !FIELD_META[name].suggest) return [];
    return suggestFromLane(lane, name, form[name]).map((v) => ({
      value: v,
      label: lines(v)[0],
      sub: lines(v).slice(1, 3).join(", "),
    }));
  };

  // -------------------------------------------- pages report text that cannot fit its box
  const report = useCallback((key, label) => {
    setOverflow((prev) => {
      if ((prev[key] || null) === label) return prev;
      const next = { ...prev };
      if (label) next[key] = label;
      else delete next[key];
      return next;
    });
  }, []);
  const reportBl = useCallback((key, label) => report(`bl:${key}`, label), [report]);
  const overflowing = [...new Set(Object.values(overflow))];

  const printedAnywhere = (name) =>
    ["bl", "attached"].some((k) => template.pages[k].fields && template.pages[k].fields[name]);
  const notPrinted = PRINTED_FIELDS.filter((f) => form[f] && !printedAnywhere(f));

  // The approval shown always reflects the stored document, never the form.
  const signed =
    !!loadedDoc && isSigned(loadedDoc) && normJob(loadedDoc.JobNo) === normJob(form.JobNo);

  const jobView = useMemo(
    () => ({
      ...form,
      attachedSheets,
      attachedSheetMarks: attachedSheets[0]?.marks || "",
      attachedSheetDescription: attachedSheets[0]?.description || "",
    }),
    [form, attachedSheets]
  );

  // -------------------------------------------- focus <-> highlight
  const focusField = (name) => {
    setActiveField(name);
    if (name === "attachedSheetMarks" || name === "attachedSheetDescription") setTab("attached");
    else if (template.pages.bl.fields && template.pages.bl.fields[name]) setTab("bl");
  };

  // Clicking a spot on the page jumps to the input that fills it.
  const pickFromPreview = (name, sheetIndex) => {
    setActiveField(name);
    let el = document.getElementById(`field-${name}`);
    if (sheetIndex !== undefined && (name === "attachedSheetMarks" || name === "attachedSheetDescription")) {
      const sheet = attachedSheets[sheetIndex];
      if (sheet) {
        setActiveSheet(sheetIndex);
        el = document.getElementById(`sheet-${sheet.id}-${name === "attachedSheetMarks" ? "marks" : "description"}`);
      }
    }
    if (el) {
      el.focus();
      if (el.scrollIntoView) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  };

  // Keep the field being edited in view inside the (scrollable) preview.
  useEffect(() => {
    const box = previewRef.current;
    if (!box || !activeField || !box.scrollTo) return;
    const el = box.querySelector(`[data-page="${tab}"] [data-overlay="${activeField}"]`);
    if (!el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < b.top + 80 || r.bottom > b.bottom - 20) {
      box.scrollTo({ top: box.scrollTop + r.top - b.top - b.height / 3, behavior: "smooth" });
    }
  }, [activeField, tab]);

  // -------------------------------------------- open a B/L
  const openJob = useCallback((found) => {
    const next = { ...EMPTY_FORM };
    FIELDS.forEach((f) => {
      if (found[f]) next[f] = found[f];
    });
    setForm(next);
    setAttachedSheets(
      Array.isArray(found.attachedSheets) && found.attachedSheets.length
        ? found.attachedSheets.map((s, i) => ({
            id: s.id ?? `${Date.now()}-${i}`,
            marks: s.marks ?? "",
            description: s.description ?? "",
          }))
        : [
            {
              id: 1,
              marks: found.attachedSheetMarks || "",
              description: found.attachedSheetDescription || "",
            },
          ]
    );
    setTypeText(found.typeText || "");
    setTemplateId(found.templateId || "standard");
    setShowSignature(found.showSignature !== undefined ? found.showSignature : true);
    setShowStamp(found.showStamp !== undefined ? found.showStamp : true);
    setLoadedId(found._id);
    setLoadedDoc(found);
    setSearchOpen(false);
    setText("Edit");
    toast("Fetched Sucessfully");
  }, []);

  const loadDraftByJobNo = useCallback(
    async (jobNo) => {
      const q = (jobNo || "").trim();
      if (!q || !user?.uid) return;
      let found = null;
      try {
        found = await findOwnJob(user.uid, q);
      } catch (err) {
        toast("Could not search: " + messageOf(err));
        return;
      }
      if (!found) {
        toast("No matching draft found for this job number.");
        return;
      }
      openJob(found);
    },
    [user?.uid, openJob]
  );

  // A revision alert opens its job here.
  useEffect(() => {
    if (selectedJobNo) {
      setSearchText(selectedJobNo);
      loadDraftByJobNo(selectedJobNo);
    }
  }, [selectedJobNo, loadDraftByJobNo]);

  // -------------------------------------------- save
  const handleSave = async () => {
    const sheets = attachedSheets.filter(
      (s, i, list) => i === 0 || list.length === 1 || (s.marks || "").trim() || (s.description || "").trim()
    );
    const content = { ...form };
    Object.assign(content, {
      attachedSheets: sheets.map((s) => ({ id: s.id, marks: s.marks || "", description: s.description || "" })),
      attachedSheetMarks: sheets[0]?.marks || "",
      attachedSheetDescription: sheets[0]?.description || "",
      showSignature,
      showStamp,
      typeText,
      templateId,
    });
    try {
      const { id } = await saveJob(user, content, { loadedId });
      setLoadedId(id);
      // once saved the document is back with the admin: the "changes requested" banner goes away
      setLoadedDoc((d) => (d && d.status === "revision_requested" ? { ...d, status: "pending" } : d));
      setText("Edit");
      toast("Saved SuccessFully");
      // Remember the values for next time. Best effort: a failure here never affects the save.
      const pair = laneIdFor(form.Consignor, form.Consignee);
      Promise.all([recordLane(user.uid, content, id), recordParties(user.uid, content, id)])
        .then(() => (pair ? loadLane(user.uid, pair).then(setLane) : null))
        .then(() => loadParties(user.uid).then(setParties))
        .catch((err) => console.warn("Could not update suggestions:", err.message));
    } catch (err) {
      toast.error(err instanceof AppError ? err.message : "Could not save: " + messageOf(err));
    }
  };

  const handleSearch = (e) => {
    if (e) e.preventDefault();
    if (!SearchText.trim()) {
      toast("Enter a Job No to search");
      return;
    }
    loadDraftByJobNo(SearchText);
  };

  const activeLabel = activeField
    ? (SECTIONS.flatMap((s) => s.fields).find((f) => f.key === activeField) || {}).label
    : null;
  const sheetCount = attachedSheets.length;

  return (
    <div className="space-y-4 pb-8 text-slate-800">
      <ToastContainer
        position="top-center"
        autoClose={5000}
        hideProgressBar={false}
        newestOnTop={false}
        closeOnClick
        rtl={false}
        pauseOnFocusLoss
        draggable
        pauseOnHover
        theme="dark"
      />

      {/* Toolbar: find a B/L, pick a layout, save */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white/95 px-4 py-2 shadow-sm backdrop-blur">
        <div className="flex items-baseline gap-2">
          <h2 className="text-xl font-bold text-slate-900">HOUSE B/L</h2>
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
              text === "Edit" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"
            }`}
          >
            {text} B/L
          </span>
          {signed && (
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-800">
              Signed · locked
            </span>
          )}
        </div>

        <form onSubmit={handleSearch} className="relative flex items-center gap-2">
          <label htmlFor="search-job" className="text-sm font-semibold">
            Search JOB NO
          </label>
          <div className="relative">
            <input
              id="search-job"
              type="text"
              name="searchtext"
              autoComplete="off"
              className={INPUT + " !w-44"}
              value={SearchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setSearchOpen(false)}
            />
            {searchOpen && results.length > 0 && (
              <ul
                role="listbox"
                aria-label="Your matching B/Ls"
                className="absolute left-0 z-30 mt-1 max-h-60 w-64 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
              >
                {results.map((r) => (
                  <li
                    key={r._id}
                    role="option"
                    aria-selected="false"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setSearchText(r.JobNo);
                      openJob(r);
                    }}
                    className="cursor-pointer px-3 py-1.5 text-sm hover:bg-blue-50"
                  >
                    <span className="font-medium text-slate-800">{r.JobNo}</span>
                    <span className="block truncate text-xs text-slate-500">{lines(r.Consignor)[0]}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button type="submit" className="secondary-button">
            Search
          </button>
        </form>

        <div className="flex items-center gap-2">
          <label htmlFor="layout" className="text-sm font-semibold">
            Layout
          </label>
          <select
            id="layout"
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            className={INPUT + " !w-48"}
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="ml-auto">
          <button type="button" onClick={handleSave} className="primary-button px-6">
            Save
          </button>
        </div>
      </div>

      {loadedDoc?.status === "revision_requested" && (
        <div role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">Changes requested by the admin</p>
          {loadedDoc.revisionComment && <p className="mt-1">{loadedDoc.revisionComment}</p>}
          <p className="mt-1 text-xs text-amber-800">Save the B/L again to send it back for approval.</p>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(340px,460px)_minmax(0,1fr)]">
        {/* ---- form ---- */}
        <div className="space-y-3">
          {FORM_SECTIONS.map((section) => (
            <fieldset key={section.id} className="panel !p-3">
              <legend className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">
                {section.title}
              </legend>
              {section.note && <p className="mb-2 text-xs text-slate-500">{section.note}</p>}
              <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
                {section.fields.map((f) => (
                  <Field
                    key={f.key}
                    id={`field-${f.key}`}
                    name={f.key}
                    label={f.label}
                    hint={f.hint}
                    multi={f.multi}
                    value={form[f.key]}
                    onChange={setField}
                    onFocus={(n) => {
                      setFocused(n);
                      focusField(n);
                    }}
                    onBlur={() => setFocused(null)}
                    suggestions={suggestionsFor(f.key)}
                    onPick={setField}
                  />
                ))}
              </div>
            </fieldset>
          ))}

          <fieldset className="panel !p-3">
            <legend className="px-1 text-xs font-bold uppercase tracking-wide text-slate-500">
              Attached sheets ({sheetCount})
            </legend>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs text-slate-500">Extra pages for marks and descriptions that do not fit on the B/L.</p>
              <button type="button" onClick={addAttachedSheet} className="primary-button !px-3 !py-1.5">
                Add sheet
              </button>
            </div>
            <div className="space-y-3">
              {attachedSheets.map((sheet, index) => (
                <div key={sheet.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-sm font-bold text-slate-800">Sheet {index + 1}</h4>
                    {attachedSheets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeAttachedSheet(sheet.id)}
                        className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="grid gap-2">
                    {[
                      ["marks", "Attached marks", "attachedSheetMarks"],
                      ["description", "Attached description", "attachedSheetDescription"],
                    ].map(([key, label, fieldName]) => (
                      <div key={key}>
                        <label htmlFor={`sheet-${sheet.id}-${key}`} className="mb-1 block text-xs font-semibold text-slate-600">
                          {label}
                        </label>
                        <textarea
                          id={`sheet-${sheet.id}-${key}`}
                          rows={4}
                          className={INPUT + " resize-y"}
                          value={sheet[key]}
                          onChange={(e) => updateAttachedSheet(sheet.id, key, e.target.value)}
                          onFocus={() => {
                            setActiveSheet(index);
                            setActiveField(fieldName);
                            setTab("attached");
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        {/* ---- live preview ---- */}
        <div
          ref={previewRef}
          className="min-w-0 lg:sticky lg:top-[64px] lg:max-h-[calc(100vh-76px)] lg:self-start lg:overflow-y-auto"
        >
          <div className="panel !p-3">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <div className="flex rounded-md bg-slate-100 p-0.5" role="tablist">
                {[
                  ["bl", PAGE_TITLES.bl],
                  ["attached", `${PAGE_TITLES.attached}s (${sheetCount})`],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={`${SEG} ${tab === k ? "bg-white shadow text-slate-900" : "text-slate-500"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex rounded-md bg-slate-100 p-0.5" aria-label="Stamp">
                {STAMPS.map((s) => (
                  <button
                    key={s.label}
                    title={s.title}
                    aria-pressed={typeText === s.value}
                    onClick={() => setTypeText(s.value)}
                    className={`${SEG} ${typeText === s.value ? "bg-white shadow text-slate-900" : "text-slate-500"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              <button
                onClick={() => setHidden((h) => !h)}
                title="Hide the printed form so only the text prints (for pre-printed paper)"
                className="secondary-button !px-3 !py-1.5"
              >
                {hidden ? "Show" : "Hide"}
              </button>
              <button
                onClick={() => setShowSignature((v) => !v)}
                title="Show or hide the signature on an approved B/L"
                className="secondary-button !px-3 !py-1.5"
              >
                {showSignature ? "Hide sign" : "Show sign"}
              </button>
              <button
                onClick={() => setShowStamp((v) => !v)}
                title="Show or hide the Approved stamp on an approved B/L"
                className="secondary-button !px-3 !py-1.5"
              >
                {showStamp ? "Hide stamp" : "Show stamp"}
              </button>
              <button
                onClick={tab === "bl" ? handlePrint : handlePrintAttached}
                className="primary-button ml-auto !px-4 !py-1.5"
              >
                Print
              </button>
            </div>

            <p className="mb-2 text-xs text-slate-500">
              {activeLabel ? (
                <>Editing “{activeLabel}” — highlighted on the page.</>
              ) : (
                <>Click a spot on the page to edit what prints there.</>
              )}{" "}
              Printing: {tab === "bl" ? PAGE_TITLES.bl : `${PAGE_TITLES.attached}s`}.
            </p>

            {overflowing.length > 0 && (
              <div
                role="alert"
                className="mb-2 rounded-md border border-red-300 bg-red-50 p-2 text-sm font-semibold text-red-700"
              >
                Too much text to fit when printed: {overflowing.join(", ")}.
                Shorten it or move it to an attached sheet.
              </div>
            )}
            {notPrinted.length > 0 && (
              <div className="mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-800">
                This layout does not print: {notPrinted.join(", ")}.
              </div>
            )}

            <div
              data-page="bl"
              style={tab === "bl" ? undefined : { height: 0, overflow: "hidden", visibility: "hidden" }}
            >
              <div className="overflow-hidden rounded border border-slate-300">
                <PageSurface
                  ref={blRef}
                  page={template.pages.bl}
                  values={form}
                  hidden={hidden}
                  typeText={typeText}
                  signed={signed}
                  showSignature={showSignature}
                  showStamp={showStamp}
                  signatureSrc={signatureSrc}
                  stampSrc={stampSrc}
                  report={reportBl}
                  activeField={tab === "bl" ? activeField : null}
                  onPick={pickFromPreview}
                />
              </div>
            </div>
            <div
              data-page="attached"
              style={tab === "attached" ? undefined : { height: 0, overflow: "hidden", visibility: "hidden" }}
            >
              <div className="overflow-hidden rounded border border-slate-300">
                <AttachedPages
                  ref={attachedRef}
                  page={template.pages.attached}
                  job={jobView}
                  sheets={sheetsOf(jobView)}
                  hidden={hidden}
                  signed={signed}
                  showSignature={showSignature}
                  showStamp={showStamp}
                  signatureSrc={signatureSrc}
                  stampSrc={stampSrc}
                  report={report}
                  activeField={tab === "attached" ? activeField : null}
                  activeSheet={activeSheet}
                  onPick={pickFromPreview}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
