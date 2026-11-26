import React from "react";
import mark from "../logo-mark.png";

// The company mark + name. The mark is decorative (alt="") because the name
// is written next to it.
const Brand = ({ size = "md", tagline = false }) => {
  const big = size === "lg";
  return (
    <div className="flex items-center gap-2.5">
      <img src={mark} alt="" className={big ? "h-12 w-12" : "h-8 w-8"} />
      <div className="leading-tight">
        <div className={`font-extrabold tracking-tight ${big ? "text-2xl" : "text-base"}`}>
          <span className="text-indigo-800">BLUE</span>
          <span className="text-slate-800">Diamond</span>
          <span className="font-semibold text-slate-600"> Logistics</span>
        </div>
        {tagline && (
          <div className="text-xs text-slate-500">Total Logistics Solution Under One Roof</div>
        )}
      </div>
    </div>
  );
};

export default Brand;
