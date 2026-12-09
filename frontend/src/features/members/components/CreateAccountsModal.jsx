// frontend/src/features/members/components/CreateAccountsModal.jsx
// Create several team accounts at once. Each gets a generated temporary password,
// optionally emailed right away; the person sets their own password at first login.

import React, { useEffect, useState } from 'react';
import Modal from '../../../components/common/Modal.jsx';
import { useCreateAccountsMutation, useSendCredentialsMutation } from '../membersApi.js';
import { useGetClientsQuery } from '../../clients/clientsApi.js';
import AccessPicker from './AccessPicker.jsx';
import {
  Plus, Trash2, Copy, Check, Eye, EyeOff, Send, CheckCircle2, AlertTriangle, AlertCircle, KeyRound, ChevronDown, ChevronRight,
} from 'lucide-react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const blankRow = (roleId = '') => ({ key: Math.random().toString(36).slice(2), name: '', email: '', roleId });

function CopyButton({ text, label = 'Copy' }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="btn-ghost btn-sm"
      title={label}
    >
      {done ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
      <span>{done ? 'Copied' : label}</span>
    </button>
  );
}

function DeliveryBadge({ delivery }) {
  if (delivery?.sent) {
    return (
      <span className="inline-flex items-center gap-1 text-2xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-3.5 h-3.5" /> Emailed
      </span>
    );
  }
  if (delivery?.skipped) {
    return <span className="text-2xs text-surface-500">Not sent yet</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-2xs font-semibold text-amber-700" title={delivery?.reason}>
      <AlertTriangle className="w-3.5 h-3.5" /> Email failed
    </span>
  );
}

export default function CreateAccountsModal({ isOpen, onClose, workspaceId, roles, emailConfigured }) {
  const defaultRole = roles.find((r) => r.slug === 'viewer')?.id || '';
  const [rows, setRows] = useState(() => [blankRow(defaultRole)]);
  const [sendNow, setSendNow] = useState(true);
  const [formError, setFormError] = useState('');
  const [results, setResults] = useState(null); // server results, with updated passwords after re-sends
  const [revealed, setRevealed] = useState({});
  const [sendingFor, setSendingFor] = useState(null);
  const [showAccess, setShowAccess] = useState(false);
  const [access, setAccess] = useState({ clientIds: [], allowedPages: null });
  const { data: clientsData } = useGetClientsQuery({ workspaceId, limit: 100 }, { skip: !workspaceId || !isOpen });
  const clientOptions = (clientsData?.data || []).map((c) => ({ id: c.id, name: c.name, websites: c.websiteCount ?? c._count?.websites }));

  // Roles load after the page: give rows without a role the default (Viewer)
  useEffect(() => {
    if (defaultRole) setRows((rs) => rs.map((r) => (r.roleId ? r : { ...r, roleId: defaultRole })));
  }, [defaultRole, isOpen]);

  const [createAccounts, { isLoading }] = useCreateAccountsMutation();
  const [sendCredentials] = useSendCredentialsMutation();

  const reset = () => {
    setRows([blankRow(defaultRole)]);
    setSendNow(true);
    setFormError('');
    setResults(null);
    setRevealed({});
    setShowAccess(false);
    setAccess({ clientIds: [], allowedPages: null });
  };
  const close = () => {
    reset();
    onClose();
  };

  const update = (key, field, value) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  // Paste "Name, email" lines (or just emails) to fill many rows at once
  const handlePaste = (text) => {
    const parsed = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/[,\t;]/).map((p) => p.trim()).filter(Boolean);
        const email = parts.find((p) => EMAIL_RE.test(p)) || '';
        const name = parts.find((p) => p !== email) || (email ? email.split('@')[0].replace(/[._-]+/g, ' ') : '');
        return { ...blankRow(rows[0]?.roleId || defaultRole), name, email };
      })
      .filter((r) => r.email);
    if (parsed.length) {
      setRows((rs) => [...rs.filter((r) => r.name || r.email), ...parsed].slice(0, 50));
      return true;
    }
    return false;
  };

  const validate = () => {
    const seen = new Set();
    for (const [i, r] of rows.entries()) {
      const n = i + 1;
      if (r.name.trim().length < 2) return `Row ${n}: enter a name`;
      if (!EMAIL_RE.test(r.email.trim())) return `Row ${n}: enter a valid email`;
      if (!r.roleId) return `Row ${n}: choose a role`;
      const e = r.email.trim().toLowerCase();
      if (seen.has(e)) return `Row ${n}: ${e} is listed twice`;
      seen.add(e);
    }
    return '';
  };

  const submit = async (e) => {
    e.preventDefault();
    const problem = validate();
    if (problem) return setFormError(problem);
    setFormError('');
    try {
      const res = await createAccounts({
        workspaceId,
        sendCredentials: sendNow && emailConfigured,
        clientIds: access.clientIds,
        allowedPages: access.allowedPages,
        accounts: rows.map((r) => ({ name: r.name.trim(), email: r.email.trim().toLowerCase(), roleId: r.roleId })),
      }).unwrap();
      setResults(res.data.results);
    } catch (err) {
      const fieldErrors = err?.data?.errors;
      setFormError(
        Array.isArray(fieldErrors) && fieldErrors.length ? fieldErrors.map((f) => f.message).join('. ') : err?.data?.message || 'Could not create the accounts.'
      );
    }
  };

  const resend = async (row) => {
    setSendingFor(row.memberId);
    try {
      const res = await sendCredentials({ workspaceId, memberId: row.memberId }).unwrap();
      setResults((rs) =>
        rs.map((r) =>
          r.memberId === row.memberId
            ? { ...r, temporaryPassword: res.data.temporaryPassword, emailDelivery: res.data.emailDelivery }
            : r
        )
      );
    } catch (err) {
      setResults((rs) =>
        rs.map((r) => (r.memberId === row.memberId ? { ...r, emailDelivery: { sent: false, reason: err?.data?.message || 'Could not send' } } : r))
      );
    } finally {
      setSendingFor(null);
    }
  };

  const created = results?.filter((r) => r.ok) || [];
  const failed = results?.filter((r) => !r.ok) || [];
  const allText = created.map((r) => `${r.name} <${r.email}> — password: ${r.temporaryPassword}`).join('\n');

  return (
    <Modal isOpen={isOpen} onClose={close} title={results ? 'Accounts created' : 'Add team accounts'} maxWidth="max-w-4xl">
      {results ? (
        <div className="space-y-4">
          {created.length > 0 && (
            <div className="p-3 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-900 text-xs">
              <strong>{created.length} account{created.length === 1 ? '' : 's'} created.</strong> Each person signs in with their
              email and temporary password, then chooses their own password. Temporary passwords are shown only now — copy them
              or email them before closing.
            </div>
          )}
          {failed.length > 0 && (
            <div className="p-3 rounded-lg border bg-rose-50 border-rose-200 text-rose-800 text-xs space-y-1">
              <strong>{failed.length} not created:</strong>
              {failed.map((r) => (
                <div key={r.email}>
                  {r.email} — {r.error}
                </div>
              ))}
            </div>
          )}

          {created.length > 0 && (
            <table className="table" data-nosort>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Role</th>
                  <th>Temporary password</th>
                  <th>Email</th>
                  <th className="text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {created.map((r) => (
                  <tr key={r.memberId}>
                    <td>
                      <div className="font-medium text-surface-900">{r.name}</div>
                      <div className="text-2xs text-surface-500">{r.email}</div>
                    </td>
                    <td className="text-xs">{r.role?.name}</td>
                    <td>
                      <div className="flex items-center gap-1">
                        <code className="font-mono text-xs bg-surface-100 px-2 py-1 rounded">
                          {revealed[r.memberId] ? r.temporaryPassword : '••••-••••-••••'}
                        </code>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => setRevealed((v) => ({ ...v, [r.memberId]: !v[r.memberId] }))}
                          title={revealed[r.memberId] ? 'Hide' : 'Show'}
                        >
                          {revealed[r.memberId] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        </button>
                        <CopyButton text={`Email: ${r.email}\nTemporary password: ${r.temporaryPassword}`} label="Copy" />
                      </div>
                    </td>
                    <td>
                      <DeliveryBadge delivery={r.emailDelivery} />
                    </td>
                    <td className="text-right">
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        disabled={sendingFor === r.memberId || !emailConfigured}
                        title={emailConfigured ? 'Email a new temporary password and the sign-in link' : 'Configure SMTP email first'}
                        onClick={() => resend(r)}
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{sendingFor === r.memberId ? 'Sending…' : r.emailDelivery?.sent ? 'Send again' : 'Send credentials'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <p className="text-2xs text-surface-500">
            "Send credentials" always creates a new temporary password, so the previous one stops working.
          </p>

          <div className="flex justify-between gap-2 pt-2 border-t border-surface-100">
            {created.length > 0 ? <CopyButton text={allText} label="Copy all sign-in details" /> : <span />}
            <div className="flex gap-2">
              <button type="button" className="btn-secondary" onClick={reset}>
                Add more
              </button>
              <button type="button" className="btn-primary" onClick={close}>
                Done
              </button>
            </div>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-xs text-surface-500">
            A secure temporary password is generated for each person. They must choose their own password the first time they sign
            in. What each person can see and do depends on their role. Tip: paste a list of <code>Name, email</code> lines into any
            email box to fill many rows at once.
          </p>

          {formError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-[1fr_1.3fr_1fr_auto] gap-2 text-2xs font-semibold uppercase tracking-wide text-surface-500 px-1">
              <span>Full name</span>
              <span>Email</span>
              <span>Role</span>
              <span className="w-8" />
            </div>
            {rows.map((r) => (
              <div key={r.key} className="grid grid-cols-[1fr_1.3fr_1fr_auto] gap-2 items-center">
                <input className="input" placeholder="Jane Doe" value={r.name} onChange={(e) => update(r.key, 'name', e.target.value)} />
                <input
                  className="input"
                  type="email"
                  placeholder="jane@agency.com"
                  value={r.email}
                  onChange={(e) => update(r.key, 'email', e.target.value)}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text');
                    if (/\n/.test(text.trim()) && handlePaste(text)) e.preventDefault();
                  }}
                />
                <select className="input" value={r.roleId} onChange={(e) => update(r.key, 'roleId', e.target.value)}>
                  <option value="">Choose a role…</option>
                  {roles.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="p-1.5 text-surface-400 hover:text-danger-600 rounded disabled:opacity-30"
                  onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  disabled={rows.length === 1}
                  title="Remove row"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="border border-surface-200 rounded-lg">
            <button
              type="button"
              className="w-full flex items-center justify-between px-3 py-2 text-xs font-semibold text-surface-700"
              onClick={() => setShowAccess((v) => !v)}
            >
              <span className="flex items-center gap-1.5">
                {showAccess ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                Clients &amp; pages for these accounts
              </span>
              <span className="font-normal text-surface-500">
                {access.clientIds.length} client{access.clientIds.length === 1 ? '' : 's'} ·{' '}
                {access.allowedPages === null ? 'all pages' : `${access.allowedPages.length} pages`}
              </span>
            </button>
            {showAccess && (
              <div className="p-3 border-t border-surface-100">
                <AccessPicker clients={clientOptions} value={access} onChange={setAccess} />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              className="btn-secondary btn-sm"
              disabled={rows.length >= 50}
              onClick={() => setRows((rs) => [...rs, blankRow(rs[rs.length - 1]?.roleId || defaultRole)])}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add another</span>
            </button>
            <label className={`flex items-center gap-2 text-xs ${emailConfigured ? 'text-surface-700' : 'text-surface-400'}`}>
              <input
                type="checkbox"
                checked={sendNow && emailConfigured}
                disabled={!emailConfigured}
                onChange={(e) => setSendNow(e.target.checked)}
              />
              Email sign-in details to each person now
              {!emailConfigured && <span>(configure SMTP first)</span>}
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
            <button type="button" onClick={close} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={isLoading} className="btn-primary">
              <KeyRound className="w-4 h-4" />
              <span>{isLoading ? 'Creating…' : `Create ${rows.length} account${rows.length === 1 ? '' : 's'}`}</span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
