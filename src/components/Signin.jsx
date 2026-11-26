import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { UserAuth } from '../context/AuthContext';
import { homeFor } from '../config/roles';

const friendlyError = (e) => {
  switch (e && e.code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    default:
      return 'Invalid email or password.';
  }
};

const Signin = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { signIn, logout, user, role, access, loading } = UserAuth();

  // Signed in with Firebase but not allowed in (deactivated, or no profile): say so and sign out.
  const blocked = !loading && !!user && !role;
  useEffect(() => {
    if (!blocked) return;
    setSubmitting(false);
    setError(
      access === 'inactive'
        ? 'This account has been deactivated. Please contact your administrator.'
        : 'This account has no access yet. Please contact your administrator.'
    );
    logout();
  }, [blocked, access, logout]);

  // Already signed in: go straight to the right page.
  if (!loading && user && role) {
    return <Navigate to={homeFor(role)} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
      // The page changes by itself once the person's profile (role) arrives.
    } catch (err) {
      setSubmitting(false);
      setError(friendlyError(err));
    }
  };

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-5xl items-center justify-center px-4 py-8">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-lg shadow-slate-200/60 lg:grid-cols-[1.1fr_0.9fr]">
        <div className="flex flex-col justify-between bg-gradient-to-br from-blue-700 via-blue-800 to-sky-900 p-8 text-white">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-blue-100">
              Workflow Portal
            </p>
            <h2 className="mt-4 text-3xl font-bold leading-tight">BlueDiamond BL</h2>
            <p className="mt-4 max-w-md text-sm text-blue-100/90">
              Manage shipping drafts, review unsigned jobs, and keep document workflows organized from one secure workspace.
            </p>
          </div>

          <div className="mt-8 rounded-2xl border border-white/15 bg-white/5 p-4 backdrop-blur-sm">
            <p className="text-xs uppercase tracking-[0.2em] text-blue-100">Operations</p>
            <p className="mt-2 text-lg font-semibold">Simple access. Clear actions. Better visibility.</p>
          </div>
        </div>

        <div className="p-8 sm:p-10">
          <div className="mb-8">
            <p className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">
              Welcome back
            </p>
            <h3 className="mt-2 text-3xl font-bold text-slate-900">Sign in</h3>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <label htmlFor="signin-email" className="block text-sm font-medium text-slate-700">Email Address</label>
              <input
                id="signin-email"
                type="email"
                autoComplete="username"
                required
                onChange={(e) => setEmail(e.target.value)}
                className="input-field"
                placeholder="you@example.com"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="signin-password" className="block text-sm font-medium text-slate-700">Password</label>
              <input
                id="signin-password"
                type="password"
                autoComplete="current-password"
                required
                onChange={(e) => setPassword(e.target.value)}
                className="input-field"
                placeholder="Enter your password"
              />
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="primary-button w-full disabled:opacity-60"
            >
              {submitting ? 'Signing in…' : 'Sign In'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default Signin;
