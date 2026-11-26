// Shared look & feel. Every screen builds its buttons, inputs and cards from
// these, so the app stays consistent and a colour/size change is made once.
const BASE_BTN =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-offset-2 disabled:opacity-50";

export const btn = {
  primary: `${BASE_BTN} bg-blue-600 text-white shadow-sm hover:bg-blue-700`,
  dark: `${BASE_BTN} bg-slate-800 text-white shadow-sm hover:bg-slate-700`,
  secondary: `${BASE_BTN} border border-slate-300 bg-white text-slate-700 shadow-sm hover:bg-slate-50`,
  success: `${BASE_BTN} bg-emerald-600 text-white shadow-sm hover:bg-emerald-700`,
  danger: `${BASE_BTN} border border-red-300 bg-white text-red-700 hover:bg-red-50`,
  ghost: `${BASE_BTN} text-slate-600 hover:bg-slate-100`,
};

export const input =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200";

export const card = "rounded-xl border border-slate-200 bg-white shadow-sm";

export const label = "mb-1 block text-xs font-semibold text-slate-600";

export const chip = {
  slate: "inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700",
  blue: "inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800",
  green: "inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800",
  amber: "inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800",
};
