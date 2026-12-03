// frontend/src/features/integrations/components/EmailSmtpModal.jsx
// Modal to configure, verify, and test workspace SMTP email settings for team invitations.

import React, { useEffect, useState } from 'react';
import { Mail, CheckCircle2, AlertTriangle, Loader2, Send, Trash2 } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import {
  useSaveEmailConfigMutation,
  useDeleteEmailConfigMutation,
  useSendTestEmailMutation,
} from '../emailApi.js';
import { errorText } from './integrationUi.jsx';

const PRESETS = [
  { id: 'gmail', label: 'Gmail / Google Workspace', host: 'smtp.gmail.com', port: 587, secure: false },
  { id: 'outlook', label: 'Outlook / Microsoft 365', host: 'smtp.office365.com', port: 587, secure: false },
  { id: 'zoho', label: 'Zoho Mail', host: 'smtp.zoho.com', port: 465, secure: true },
];

export default function EmailSmtpModal({ isOpen, onClose, workspaceId, emailConfig, defaultUserEmail, onNotice }) {
  const [saveConfig, { isLoading: isSaving }] = useSaveEmailConfigMutation();
  const [deleteConfig, { isLoading: isDeleting }] = useDeleteEmailConfigMutation();
  const [sendTest, { isLoading: isTesting }] = useSendTestEmailMutation();

  const [host, setHost] = useState('');
  const [port, setPort] = useState('587');
  const [secure, setSecure] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fromName, setFromName] = useState('Missive SEO Intelligence');
  const [fromEmail, setFromEmail] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [testRecipient, setTestRecipient] = useState('');
  const [feedback, setFeedback] = useState(null); // { tone: 'good'|'bad', text }

  const existing = emailConfig?.workspaceConfig;

  useEffect(() => {
    if (!isOpen) return;
    setFeedback(null);
    if (existing) {
      setHost(existing.host || '');
      setPort(String(existing.port || 587));
      setSecure(Boolean(existing.secure));
      setUsername(existing.username || '');
      setPassword('');
      setFromName(existing.fromName || 'Missive SEO Intelligence');
      setFromEmail(existing.fromEmail || '');
      setIsEnabled(existing.isEnabled !== false);
    } else {
      setHost('smtp.gmail.com');
      setPort('587');
      setSecure(false);
      setUsername('');
      setPassword('');
      setFromName('Missive SEO Intelligence');
      setFromEmail('');
      setIsEnabled(true);
    }
    setTestRecipient(defaultUserEmail || '');
  }, [isOpen, existing, defaultUserEmail]);

  const applyPreset = (preset) => {
    setHost(preset.host);
    setPort(String(preset.port));
    setSecure(preset.secure);
    setFeedback(null);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await saveConfig({
        workspaceId,
        host: host.trim(),
        port: Number(port) || 587,
        secure,
        username: username.trim(),
        password: password || undefined,
        fromName: fromName.trim() || 'Missive SEO Intelligence',
        fromEmail: (fromEmail.trim() || username.trim()),
        isEnabled,
      }).unwrap();

      setPassword('');
      setFeedback({ tone: 'good', text: 'SMTP settings verified and saved.' });
      onNotice?.({ tone: 'good', text: 'Email (SMTP) integration verified and saved.' });
    } catch (err) {
      setFeedback({ tone: 'bad', text: errorText(err) });
    }
  };

  const handleSendTest = async () => {
    setFeedback(null);
    try {
      const res = await sendTest({
        workspaceId,
        toEmail: testRecipient.trim() || undefined,
      }).unwrap();
      setFeedback({ tone: 'good', text: res.message || `Test email sent to ${testRecipient}.` });
    } catch (err) {
      setFeedback({ tone: 'bad', text: errorText(err) });
    }
  };

  const handleRemove = async () => {
    setFeedback(null);
    try {
      await deleteConfig(workspaceId).unwrap();
      onNotice?.({ tone: 'good', text: 'Workspace SMTP configuration removed.' });
      onClose();
    } catch (err) {
      setFeedback({ tone: 'bad', text: errorText(err) });
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Email Integration (SMTP)" maxWidth="max-w-lg">
      <form onSubmit={handleSave} className="space-y-4">
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-start gap-2.5">
          <Mail className="w-4 h-4 text-indigo-600 mt-0.5 flex-shrink-0" />
          <div>
            <p className="font-semibold">Automated Team Invitation Emails</p>
            <p className="mt-0.5 text-indigo-800">
              Password is stored encrypted (AES-256-GCM). For Gmail, enable 2-Step Verification and use a 16-character{' '}
              <strong>App Password</strong>.
            </p>
          </div>
        </div>

        {/* Quick presets */}
        <div>
          <span className="block text-2xs font-semibold uppercase tracking-wider text-surface-400 mb-1.5">
            Quick Provider Presets
          </span>
          <div className="flex flex-wrap gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className="btn-secondary btn-sm text-xs"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
              feedback.tone === 'good'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {feedback.tone === 'good' ? (
              <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="label">SMTP Host *</label>
            <input
              type="text"
              required
              className="input"
              placeholder="smtp.gmail.com"
              value={host}
              onChange={(e) => setHost(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Port *</label>
            <input
              type="number"
              required
              min={1}
              max={65535}
              className="input"
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">SMTP Username / Email *</label>
            <input
              type="text"
              required
              className="input"
              placeholder="team@youragency.com"
              value={username}
              onChange={(e) => {
                const val = e.target.value;
                setUsername(val);
                if (!fromEmail && val.includes('@')) setFromEmail(val);
              }}
            />
          </div>
          <div>
            <label className="label">
              {existing?.hasPassword ? 'Password / App Password (leave blank to keep)' : 'Password / App Password *'}
            </label>
            <input
              type="password"
              required={!existing?.hasPassword}
              autoComplete="new-password"
              className="input font-mono text-xs"
              placeholder={existing?.hasPassword ? '•••••••• (saved)' : '16-char app password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="label">Sender Name *</label>
            <input
              type="text"
              required
              className="input"
              placeholder="Missive SEO Intelligence"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
            />
          </div>
          <div>
            <label className="label">Sender Email *</label>
            <input
              type="email"
              required
              className="input"
              placeholder="invites@youragency.com"
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-surface-700 cursor-pointer">
            <input
              type="checkbox"
              checked={secure}
              onChange={(e) => setSecure(e.target.checked)}
              className="rounded border-surface-300 text-brand-600 focus:ring-brand-500"
            />
            <span>Use implicit SSL/TLS (usually port 465; keep unchecked for port 587 STARTTLS)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-surface-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="rounded border-surface-300 text-brand-600 focus:ring-brand-500"
            />
            <span>Enabled</span>
          </label>
        </div>

        {/* Test Email Box */}
        {(existing || emailConfig?.configured) && (
          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200 space-y-2">
            <span className="block text-xs font-medium text-surface-700">Send a test email (using saved settings)</span>
            <div className="flex items-center gap-2">
              <input
                type="email"
                className="input text-xs flex-1"
                placeholder="recipient@example.com"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
              />
              <button
                type="button"
                onClick={handleSendTest}
                disabled={isTesting}
                className="btn-secondary btn-sm whitespace-nowrap"
              >
                {isTesting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{isTesting ? 'Sending…' : 'Send Test'}</span>
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-3 border-t border-surface-100">
          <div>
            {existing && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={isDeleting}
                className="btn-ghost btn-sm text-rose-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Removing…' : 'Remove'}</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Close
            </button>
            <button type="submit" disabled={isSaving} className="btn-primary">
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              <span>{isSaving ? 'Verifying & Saving…' : 'Verify & Save SMTP'}</span>
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
