// frontend/src/pages/auth/SetPasswordPage.jsx
// First sign-in for accounts created by an admin: choose your own password
// before using the workspace. The temporary password is carried over from the
// login form when possible, so it isn't typed twice.

import React, { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { useChangePasswordMutation, useLogoutMutation } from '../../features/auth/authApi.js';
import { selectCurrentUser, selectActiveWorkspace, selectCurrentRole } from '../../features/auth/authSlice.js';
import { peekLoginPassword, forgetLoginPassword } from '../../features/auth/firstLogin.js';
import { BarChart2, Eye, EyeOff, AlertCircle, Check, ShieldCheck } from 'lucide-react';

const RULES = [
  { test: (v) => v.length >= 8, label: 'At least 8 characters' },
  { test: (v) => /[A-Z]/.test(v), label: 'An uppercase letter' },
  { test: (v) => /[a-z]/.test(v), label: 'A lowercase letter' },
  { test: (v) => /[0-9]/.test(v), label: 'A number' },
];

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter the temporary password you were sent'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(100)
      .regex(/[A-Z]/, 'Add an uppercase letter')
      .regex(/[a-z]/, 'Add a lowercase letter')
      .regex(/[0-9]/, 'Add a number'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, { message: 'Passwords do not match', path: ['confirmPassword'] })
  .refine((d) => d.newPassword !== d.currentPassword, { message: 'Choose a password different from the temporary one', path: ['newPassword'] });

export default function SetPasswordPage() {
  const navigate = useNavigate();
  const user = useSelector(selectCurrentUser);
  const workspace = useSelector(selectActiveWorkspace);
  const role = useSelector(selectCurrentRole);
  const [changePassword, { isLoading }] = useChangePasswordMutation();
  const [logout] = useLogoutMutation();
  const [show, setShow] = useState(false);
  const [apiError, setApiError] = useState('');

  // Carried over from the login form in memory; never stored anywhere
  const carried = useMemo(() => peekLoginPassword(), []);

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema), defaultValues: { currentPassword: carried || '' } });
  const newPassword = watch('newPassword') || '';

  const onSubmit = async (data) => {
    setApiError('');
    try {
      await changePassword(data).unwrap();
      forgetLoginPassword();
      navigate('/', { replace: true });
    } catch (err) {
      const list = err?.data?.errors;
      setApiError(Array.isArray(list) && list.length ? list.map((e) => e.message).join('. ') : err?.data?.message || 'Could not set your password.');
    }
  };

  return (
    <div className="min-h-screen bg-surface-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 bg-brand-600 rounded-xl mb-3 shadow-sm">
            <BarChart2 className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Welcome{user?.name ? `, ${user.name.split(' ')[0]}` : ''}</h1>
          <p className="text-sm text-surface-500 mt-1">
            {workspace?.name ? (
              <>
                You're joining <strong>{workspace.name}</strong>
                {role?.name ? <> as <strong>{role.name}</strong></> : null}.
              </>
            ) : (
              'SEO Intelligence Platform'
            )}
          </p>
        </div>

        <div className="card shadow-dropdown">
          <div className="card-header border-b border-surface-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand-600" />
            <h2 className="text-base font-semibold text-surface-900">Choose your password</h2>
          </div>
          <div className="card-body">
            <p className="text-xs text-surface-500 mb-4">
              You signed in with a temporary password. Set your own password to continue — the temporary one will stop working.
            </p>

            {apiError && (
              <div className="mb-4 rounded-lg bg-danger-50 border border-danger-200 p-3.5 flex items-start gap-2.5 text-danger-700 text-xs">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{apiError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <input type="email" value={user?.email || ''} autoComplete="username" readOnly hidden />

              {!carried && (
                <div>
                  <label className="label">Temporary password</label>
                  <input
                    type="password"
                    className={`input ${errors.currentPassword ? 'input-error' : ''}`}
                    autoComplete="current-password"
                    {...register('currentPassword')}
                  />
                  {errors.currentPassword && <p className="field-error">{errors.currentPassword.message}</p>}
                </div>
              )}

              <div>
                <label className="label">New password</label>
                <div className="relative">
                  <input
                    type={show ? 'text' : 'password'}
                    className={`input pr-10 ${errors.newPassword ? 'input-error' : ''}`}
                    autoComplete="new-password"
                    autoFocus
                    {...register('newPassword')}
                  />
                  <button
                    type="button"
                    onClick={() => setShow(!show)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-surface-400 hover:text-surface-600"
                  >
                    {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <ul className="mt-2 grid grid-cols-2 gap-1">
                  {RULES.map((r) => {
                    const ok = r.test(newPassword);
                    return (
                      <li key={r.label} className={`flex items-center gap-1.5 text-2xs ${ok ? 'text-emerald-700' : 'text-surface-400'}`}>
                        <Check className={`w-3 h-3 ${ok ? '' : 'opacity-30'}`} />
                        {r.label}
                      </li>
                    );
                  })}
                </ul>
                {errors.newPassword && <p className="field-error">{errors.newPassword.message}</p>}
              </div>

              <div>
                <label className="label">Confirm new password</label>
                <input
                  type={show ? 'text' : 'password'}
                  className={`input ${errors.confirmPassword ? 'input-error' : ''}`}
                  autoComplete="new-password"
                  {...register('confirmPassword')}
                />
                {errors.confirmPassword && <p className="field-error">{errors.confirmPassword.message}</p>}
              </div>

              <button type="submit" disabled={isLoading} className="btn-primary w-full justify-center mt-2">
                {isLoading ? 'Saving…' : 'Set password and continue'}
              </button>
            </form>
          </div>
        </div>

        <div className="text-center mt-6 text-xs text-surface-400">
          Not you?{' '}
          <button type="button" onClick={() => {
              forgetLoginPassword();
              logout();
            }} className="font-medium text-brand-600 hover:text-brand-700">
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
