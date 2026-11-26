import React, { useState } from "react";
import { UserAuth } from "../context/AuthContext";
import { changeOwnPassword } from "../services/auth";
import Brand from "./Brand";
import { btn, card, input, label } from "./ui";

// Shown instead of the app when an admin created the account: the person must
// replace the temporary password they were handed before they can do anything.
const ChangePassword = () => {
  const { user, logout } = UserAuth();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== again) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await changeOwnPassword(user.uid, password);
    } catch (err) {
      setBusy(false);
      setError(
        err && err.code === "auth/requires-recent-login"
          ? "Please sign out and sign in again, then change the password."
          : (err && err.message) || "Could not change the password."
      );
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-6 p-4">
      <Brand />
      <form onSubmit={submit} className={`${card} w-full max-w-md space-y-4 p-7`}>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Choose a new password</h1>
          <p className="mt-1 text-sm text-slate-500">
            Your administrator gave you a temporary password. Set your own to continue.
          </p>
        </div>
        <div>
          <label htmlFor="new-password" className={label}>
            New password
          </label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            className={`${input} w-full`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="confirm-password" className={label}>
            Repeat the new password
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            className={`${input} w-full`}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button disabled={busy} className={`${btn.primary} flex-1`}>
            {busy ? "Saving…" : "Set password"}
          </button>
          <button type="button" onClick={logout} className={btn.secondary}>
            Logout
          </button>
        </div>
      </form>
    </div>
  );
};

export default ChangePassword;
