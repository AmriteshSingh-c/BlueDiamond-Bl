import React from "react";
import { btn, chip } from "./ui";

const STAMP = { bl: "Draft", original: "Original" };

// One unsigned job in the admin's to-do list.
const AdminList = ({ draft, handleClick, selected }) => {
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 transition-colors ${
        selected ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-white hover:border-slate-300"
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-base font-bold text-slate-900">{draft.JobNo}</span>
          <span className={draft.typeText === "original" ? chip.green : chip.amber}>
            {STAMP[draft.typeText] || "Non-negotiable"}
          </span>
        </div>
        <div className="mt-0.5 truncate text-sm text-slate-500">
          Edited by <span className="font-medium text-slate-700">{draft.lastEdited}</span>
        </div>
      </div>
      <button
        className={selected ? btn.primary : btn.secondary}
        onClick={() => {
          handleClick(draft);
        }}
      >
        Check Preview
      </button>
    </div>
  );
};

export default AdminList;
