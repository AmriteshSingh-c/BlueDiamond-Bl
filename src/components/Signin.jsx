import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { UserAuth } from '../context/AuthContext';
import { homeFor } from '../config/roles';
import Brand from './Brand';
import { btn, card, input, label } from './ui';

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
    <div className='flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-white to-blue-50 p-4'>
      <div className='w-full max-w-md'>
        <div className='mb-6 flex justify-center'>
          <Brand size='lg' tagline />
        </div>
        <div className={`${card} p-7`}>
          <h1 className='text-xl font-bold text-slate-900'>Sign in</h1>
          <p className='mt-1 text-sm text-slate-500'>
            Use your work account to manage House B/Ls.
          </p>
          <form onSubmit={handleSubmit} className='mt-5 space-y-4'>
            <div>
              <label htmlFor='signin-email' className={label}>Email Address</label>
              <input
                id='signin-email'
                type='email'
                autoComplete='username'
                required
                onChange={(e) => setEmail(e.target.value)}
                className={`${input} w-full`}
                placeholder='you@example.com'
              />
            </div>
            <div>
              <label htmlFor='signin-password' className={label}>Password</label>
              <input
                id='signin-password'
                type='password'
                autoComplete='current-password'
                required
                onChange={(e) => setPassword(e.target.value)}
                className={`${input} w-full`}
                placeholder='Enter your password'
              />
            </div>
            {error && (
              <p
                role='alert'
                className='rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700'
              >
                {error}
              </p>
            )}
            <button
              type='submit'
              disabled={submitting}
              className={`${btn.primary} w-full py-2.5 text-base`}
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
