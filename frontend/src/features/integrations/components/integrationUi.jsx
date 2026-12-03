// frontend/src/features/integrations/components/integrationUi.jsx
// Small shared pieces for the Integrations tabs.

import React from 'react';
import { BarChart3, Search, Zap, Globe, Mail } from 'lucide-react';

export const TOOLS = [
  { type: 'GA4', name: 'Google Analytics 4', short: 'GA4', icon: BarChart3, tint: 'bg-blue-50 text-blue-700' },
  { type: 'GSC', name: 'Google Search Console', short: 'Search Console', icon: Search, tint: 'bg-emerald-50 text-emerald-700' },
  { type: 'CLARITY', name: 'Microsoft Clarity', short: 'Clarity', icon: Zap, tint: 'bg-purple-50 text-purple-700' },
  { type: 'BING', name: 'Bing Webmaster Tools', short: 'Bing', icon: Globe, tint: 'bg-cyan-50 text-cyan-700' },
  { type: 'EMAIL', name: 'Email (SMTP)', short: 'Email', icon: Mail, tint: 'bg-indigo-50 text-indigo-700' },
];
export const toolOf = (type) => TOOLS.find((t) => t.type === type);

export const isLive = (status) => ['CONNECTED', 'SYNCING'].includes(status);
export const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';

export function timeAgo(date) {
  if (!date) return null;
  const mins = Math.round((Date.now() - new Date(date).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

/** Account label for a website's tool connection, e.g. "urvish@…" or "Bing · site". */
export function accountLabel(conn) {
  if (!conn) return null;
  if (conn.googleAccount) return conn.googleAccount.email;
  if (conn.clarityConnection) return conn.clarityConnection.projectName || conn.clarityConnection.projectId;
  if (conn.bingAccount) return conn.bingAccount.name;
  return null;
}

export function StatusPill({ connected, label, tone }) {
  const t = tone || (connected ? 'good' : 'off');
  const styles = {
    good: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    off: 'bg-surface-100 text-surface-500 border-surface-200',
    warn: 'bg-amber-50 text-amber-700 border-amber-200',
    bad: 'bg-rose-50 text-rose-700 border-rose-200',
  }[t];
  const dot = { good: 'bg-emerald-500', off: 'bg-surface-400', warn: 'bg-amber-500', bad: 'bg-rose-500' }[t];
  return (
    <span className={`inline-flex items-center gap-1 text-2xs px-2 py-0.5 rounded-full font-semibold whitespace-nowrap border ${styles}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dot}`} />
      {label || (connected ? 'Connected' : 'Not connected')}
    </span>
  );
}

export function ToolIcon({ type, size = 'w-8 h-8' }) {
  const tool = toolOf(type);
  const Icon = tool.icon;
  return (
    <span className={`${size} rounded-lg flex items-center justify-center flex-shrink-0 ${tool.tint}`}>
      <Icon className="w-4 h-4" />
    </span>
  );
}

/** "Used by" chips: website domain + tool. */
export function UsedBy({ items }) {
  if (!items.length) return <span className="text-xs text-surface-400">Not used by any website yet</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {items.map((u) => (
        <span key={`${u.websiteId}-${u.tool}`} className="inline-flex items-center gap-1 text-2xs px-1.5 py-0.5 rounded bg-surface-100 text-surface-700">
          {u.domain}
          {u.tool && <span className="text-surface-400">· {u.tool}</span>}
        </span>
      ))}
    </div>
  );
}

/** Small form dialog for adding/renaming accounts and replacing keys. */
export function AccountFormDialog({ open, title, fields, submitText, onSubmit, onClose, note }) {
  const [values, setValues] = React.useState({});
  const [error, setError] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    if (open) {
      setValues(Object.fromEntries(fields.map((f) => [f.name, f.initial || ''])));
      setError(null);
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const missing = fields.some((f) => f.required && !String(values[f.name] || '').trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-surface-950/50 backdrop-blur-xs" onClick={onClose} />
      <form onSubmit={submit} className="relative w-full max-w-md rounded-xl bg-white border border-surface-200 shadow-dropdown p-5 space-y-4">
        <h3 className="text-base font-semibold text-surface-900">{title}</h3>
        {note && <p className="text-xs text-surface-600">{note}</p>}
        {fields.map((f) => (
          <label key={f.name} className="block">
            <span className="block text-xs font-medium text-surface-700 mb-1">{f.label}</span>
            <input
              className={`input w-full ${f.secret ? 'font-mono text-xs' : ''}`}
              type={f.secret ? 'password' : 'text'}
              autoComplete="off"
              spellCheck={!f.secret}
              placeholder={f.placeholder}
              value={values[f.name] || ''}
              onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            />
            {f.help && <span className="block text-2xs text-surface-400 mt-1">{f.help}</span>}
          </label>
        ))}
        {error && <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">{error}</p>}
        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary btn-sm" disabled={busy || missing}>
            {busy ? 'Saving…' : submitText}
          </button>
        </div>
      </form>
    </div>
  );
}
