import React from "react";
import { useNavigate } from "react-router-dom";
import { UserAuth } from "../context/AuthContext";
import { ROLE_LABEL } from "../config/roles";
import Brand from "./Brand";
import { btn, chip } from "./ui";

// Slim top bar shown on every signed-in screen: brand on the left, who is
// signed in (with their role) and Logout on the right.
const Account = () => {
  const { user, logout, role } = UserAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    try {
      await logout();
      navigate("/");
      console.log("You are logged out");
    } catch (e) {
      console.log(e.message);
    }
  };

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2.5">
        <Brand />
        <div className="ml-auto flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-sm font-bold uppercase text-indigo-800"
            >
              {user && user.email ? user.email[0] : "?"}
            </span>
            <div className="hidden leading-tight sm:block">
              <div className="text-sm font-semibold text-slate-800">{user && user.email}</div>
              <span className={role === "admin" ? chip.blue : chip.slate}>
                {ROLE_LABEL[role] || ""}
              </span>
            </div>
          </div>
          <button onClick={handleLogout} className={btn.secondary}>
            Logout
          </button>
        </div>
      </div>
    </header>
  );
};

export default Account;
