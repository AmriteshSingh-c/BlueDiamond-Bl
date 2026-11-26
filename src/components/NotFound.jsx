import React from "react";
import { Link } from "react-router-dom";
import Brand from "./Brand";
import { btn, card } from "./ui";

const NotFound = () => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
    <Brand />
    <div className={`${card} w-full max-w-md p-8 text-center`}>
      <div className="text-5xl font-extrabold text-slate-300" aria-hidden="true">404</div>
      <p className="mt-2 text-xl font-bold text-slate-900">Page not found</p>
      <p className="mt-1 text-sm text-slate-500">
        The page you are looking for does not exist or has moved.
      </p>
      <Link to="/" className={`${btn.primary} mt-5`}>
        Go to the home page
      </Link>
    </div>
  </div>
);

export default NotFound;
