import React from "react";
import { Link } from "react-router-dom";

const NotFound = () => (
  <div className="panel mx-auto max-w-md text-center">
    <p className="text-5xl font-extrabold text-slate-300">404</p>
    <p className="mt-2 text-xl font-bold text-slate-900">Page not found</p>
    <Link to="/" className="primary-button mt-5">
      Go to the home page
    </Link>
  </div>
);

export default NotFound;
