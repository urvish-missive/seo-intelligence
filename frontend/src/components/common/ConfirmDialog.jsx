// frontend/src/components/common/ConfirmDialog.jsx
// App-wide confirmation dialog, used instead of the browser's window.confirm().
//
//   const confirm = useConfirm();
//   if (await confirm({ title: 'Delete report?', message: '…', confirmText: 'Delete', tone: 'danger' })) { … }
//
// Escape or clicking outside cancels; Enter confirms.

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';

const ConfirmContext = createContext(null);

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null); // { options, resolve }
  const confirmButtonRef = useRef(null);

  const confirm = useCallback(
    (options = {}) =>
      new Promise((resolve) => {
        setRequest({ options: typeof options === 'string' ? { message: options } : options, resolve });
      }),
    []
  );

  const close = useCallback(
    (result) => {
      request?.resolve(result);
      setRequest(null);
    },
    [request]
  );

  useEffect(() => {
    if (!request) return undefined;
    confirmButtonRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, close]);

  const o = request?.options || {};
  const danger = o.tone === 'danger';

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="presentation">
          <div className="fixed inset-0 bg-surface-950/50 backdrop-blur-xs" onClick={() => close(false)} />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby="confirm-message"
            className="relative w-full max-w-md rounded-xl bg-white border border-surface-200 shadow-dropdown p-5"
          >
            <div className="flex gap-3">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 ${
                  danger ? 'bg-rose-50 text-rose-600' : 'bg-brand-50 text-brand-600'
                }`}
              >
                {danger ? <AlertTriangle className="w-5 h-5" /> : <HelpCircle className="w-5 h-5" />}
              </div>
              <div className="min-w-0">
                <h3 id="confirm-title" className="text-base font-semibold text-surface-900">
                  {o.title || 'Are you sure?'}
                </h3>
                {o.message && (
                  <p id="confirm-message" className="mt-1 text-sm text-surface-600 whitespace-pre-line">
                    {o.message}
                  </p>
                )}
              </div>
            </div>
            <form
              className="mt-5 flex justify-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                close(true);
              }}
            >
              <button type="button" className="btn-secondary btn-sm" onClick={() => close(false)}>
                {o.cancelText || 'Cancel'}
              </button>
              <button ref={confirmButtonRef} type="submit" className={`${danger ? 'btn-danger' : 'btn-primary'} btn-sm`}>
                {o.confirmText || 'Confirm'}
              </button>
            </form>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

/** Returns confirm(options) → Promise<boolean>. */
export function useConfirm() {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>');
  return ctx;
}
