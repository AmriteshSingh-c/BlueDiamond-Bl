import React, { useState } from "react";
import { UserAuth } from "../context/AuthContext";
import { changeOwnPassword } from "../services/auth";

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
    <div className="mx-auto max-w-md">
      <form onSubmit={submit} className="panel space-y-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Choose a new password</h2>
          <p className="mt-1 text-sm text-slate-500">
            Your administrator gave you a temporary password. Set your own to continue.
          </p>
        </div>
        <div className="space-y-2">
          <label htmlFor="new-password" className="block text-sm font-medium text-slate-700">
            New password
          </label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            className="input-field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <label htmlFor="confirm-password" className="block text-sm font-medium text-slate-700">
            Repeat the new password
          </label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            className="input-field"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex gap-3">
          <button disabled={busy} className="primary-button flex-1 disabled:opacity-60">
            {busy ? "Saving…" : "Set password"}
          </button>
          <button type="button" onClick={logout} className="secondary-button">
            Logout
          </button>
        </div>
      </form>
    </div>
  );
};

export default ChangePassword;
