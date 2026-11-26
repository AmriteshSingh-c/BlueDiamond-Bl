// Helpers for B/L job documents stored in the Firestore "bldraft" collection.

export const normJob = (s) => String(s ?? "").trim().toLowerCase();

// "sign" has historically been stored as the string "true"/"false" and sometimes
// as a boolean. Treat both forms the same way.
export const isSigned = (draft) =>
  !!draft && (draft.sign === true || draft.sign === "true");

// Firestore document ids cannot contain "/" and cannot be "." or "..".
// Job numbers such as "BD/2024/001" are stored under "BD%2F2024%2F001"
// (the JobNo field keeps the original text). Ids that never contained "/"
// are unchanged, so existing documents keep working.
export const docIdFor = (jobNo) => {
  // "%" is encoded first so that "A/B" (-> A%2FB) and a Job No literally typed as "A%2FB"
  // (-> A%252FB) can never end up with the same document id.
  const id = String(jobNo ?? "").trim().replace(/%/g, "%25").replace(/\//g, "%2F");
  if (!id || id === "." || id === ".." || /^__.*__$/.test(id)) return null;
  return id;
};

export const byJobNo = (a, b) =>
  String(a.JobNo).localeCompare(String(b.JobNo), undefined, {
    numeric: true,
    sensitivity: "base",
  });

// Applied inside react-to-print's hidden iframe: A4 with no margin, no body margin (a stray
// 8px would push the page onto a second sheet) and backgrounds / colours printed as shown.
export const PRINT_PAGE_STYLE =
  "@page { size: A4; margin: 0; } html, body { margin: 0; padding: 0; } " +
  "* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }";
