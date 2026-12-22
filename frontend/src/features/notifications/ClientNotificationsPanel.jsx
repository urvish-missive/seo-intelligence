// frontend/src/features/notifications/ClientNotificationsPanel.jsx
// Super Admin: who receives this client's overview emails and alerts, and how often.

import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, Mail, RefreshCw, Send, Siren, X } from 'lucide-react';
import Modal from '../../components/common/Modal.jsx';
import {
  useGetClientNotificationsQuery,
  useUpdateClientNotificationsMutation,
  useLazyPreviewClientReportQuery,
  useSendClientReportMutation,
  useLazyCheckClientAlertsQuery,
} from './notificationsApi.js';

const REPORTS = [
  { key: 'dailyReport', period: 'daily', label: 'Daily', when: "Every morning (from 9:00, client's time zone): yesterday vs the day before." },
  { key: 'weeklyReport', period: 'weekly', label: 'Weekly', when: 'Every Monday: last week (Mon–Sun) vs the week before.' },
  { key: 'monthlyReport', period: 'monthly', label: 'Monthly', when: 'On the 1st: last month vs the month before.' },
];
const ALERTS = [
  { key: 'traffic', label: 'Sudden traffic drop or rise', hint: 'Half the usual level or less, or double or more. Checked in Google Analytics, Search Console, Bing, Clarity and Missive tracking.' },
  { key: 'country', label: 'Sudden traffic from a country', hint: '30+ visits (or 20+ Google clicks) in a day, and at least 4× what that country usually sends.' },
  { key: 'pages', label: 'Important page changed, broken or deleted', hint: 'The 10 pages with the most traffic are opened every hour. Also warns when one suddenly loses its traffic or fills with errors.' },
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 flex-shrink-0 rounded-full transition-colors ${checked ? 'bg-brand-600' : 'bg-surface-300'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  );
}

export default function ClientNotificationsPanel({ workspaceId, clientId }) {
  const { data, isLoading, error } = useGetClientNotificationsQuery({ workspaceId, clientId }, { skip: !workspaceId || !clientId });
  const [save, { isLoading: saving }] = useUpdateClientNotificationsMutation();
  const [loadPreview, { isFetching: previewing }] = useLazyPreviewClientReportQuery();
  const [sendNow, { isLoading: sending }] = useSendClientReportMutation();
  const [checkAlerts, { isFetching: checking }] = useLazyCheckClientAlertsQuery();

  const [form, setForm] = useState(null);
  const [emailInput, setEmailInput] = useState('');
  const [msg, setMsg] = useState(null); // { ok, text }
  const [preview, setPreview] = useState(null); // { period, previewId, generatedAt, writtenBy, subject, html }
  const [sendTo, setSendTo] = useState('');
  const [previewMsg, setPreviewMsg] = useState(null); // { ok, text }, shown inside the preview
  const [alertCheck, setAlertCheck] = useState(null);

  const s = data?.data;
  useEffect(() => {
    if (s)
      setForm({
        recipients: s.recipients,
        dailyReport: s.dailyReport,
        weeklyReport: s.weeklyReport,
        monthlyReport: s.monthlyReport,
        alertsEnabled: s.alertsEnabled,
        alertTypes: s.alertTypes,
      });
  }, [s]);

  if (isLoading || (!form && !error)) return <div className="card p-8 text-center text-sm text-surface-400">Loading…</div>;
  if (error) return <div className="card p-4 text-sm text-rose-700">{error?.data?.message || 'Could not load email settings.'}</div>;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const addEmails = (text) => {
    const found = String(text).split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const bad = found.filter((e) => !EMAIL.test(e));
    const good = found.filter((e) => EMAIL.test(e) && !form.recipients.includes(e));
    if (good.length) set({ recipients: [...form.recipients, ...good] });
    setEmailInput(bad.join(', '));
    if (bad.length) setMsg({ ok: false, text: `Not a valid email: ${bad.join(', ')}` });
  };
  const flash = (ok, text) => setMsg({ ok, text });

  const submit = async () => {
    setMsg(null);
    if (emailInput.trim()) return addEmails(emailInput);
    const anyOn = form.dailyReport || form.weeklyReport || form.monthlyReport || form.alertsEnabled;
    if (anyOn && !form.recipients.length) return flash(false, 'Add at least one recipient email.');
    if (form.alertsEnabled && !form.alertTypes.length) return flash(false, 'Choose at least one alert type, or turn alerts off.');
    try {
      await save({ workspaceId, clientId, ...form }).unwrap();
      flash(true, 'Saved.');
    } catch (err) {
      flash(false, err?.data?.message || 'Could not save.');
    }
  };

  const doPreview = async (period) => {
    setMsg(null);
    try {
      const r = await loadPreview({ workspaceId, clientId, period }).unwrap();
      setPreviewMsg(null);
      setPreview({ ...r.data, period });
    } catch (err) {
      flash(false, err?.data?.message || 'Could not build the preview.');
    }
  };
  const doRegenerate = async () => {
    setPreviewMsg(null);
    const { period } = preview;
    try {
      const r = await loadPreview({ workspaceId, clientId, period, refresh: true }).unwrap();
      setPreview((p) => (p ? { ...r.data, period } : p)); // stay closed if it was closed meanwhile
    } catch (err) {
      setPreviewMsg({ ok: false, text: err?.data?.message || 'Could not regenerate the email.' });
    }
  };
  /** Send exactly the email on screen to the addresses typed in the preview. */
  const doSendPreview = async (e) => {
    e.preventDefault();
    const to = [...new Set(sendTo.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
    const bad = to.filter((x) => !EMAIL.test(x));
    if (!to.length) return setPreviewMsg({ ok: false, text: 'Enter at least one email address.' });
    if (bad.length) return setPreviewMsg({ ok: false, text: `Not a valid email: ${bad.join(', ')}` });
    setPreviewMsg(null);
    try {
      const r = (await sendNow({ workspaceId, clientId, period: preview.period, to, previewId: preview.previewId }).unwrap()).data;
      setPreviewMsg({ ok: r.sent, text: r.sent ? `Sent to ${r.recipients.join(', ')}.` : `Not sent: ${r.reason}` });
    } catch (err) {
      setPreviewMsg({ ok: false, text: err?.data?.message || 'Could not send.' });
    }
  };
  const doSend = async (period) => {
    setMsg(null);
    if (!s.recipients.length) return flash(false, 'Save at least one recipient first.');
    try {
      const r = (await sendNow({ workspaceId, clientId, period }).unwrap()).data;
      flash(r.sent, r.sent ? `Sent "${r.subject}" to ${r.recipients.join(', ')}.` : `Not sent: ${r.reason}`);
    } catch (err) {
      flash(false, err?.data?.message || 'Could not send.');
    }
  };
  const doCheck = async () => {
    setMsg(null);
    try {
      setAlertCheck((await checkAlerts({ workspaceId, clientId }).unwrap()).data);
    } catch (err) {
      flash(false, err?.data?.message || 'Could not check alerts.');
    }
  };

  return (
    <div className="space-y-5">
      {!s.emailConfigured && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-900 text-xs flex gap-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>Email sending (SMTP) isn't set up yet, so nothing can be sent. Add it under Settings → Email first.</span>
        </div>
      )}
      {msg && (
        <div className={`p-3 rounded-lg text-xs flex gap-2 border ${msg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Recipients */}
      <div className="card p-5 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-surface-900 flex items-center gap-2"><Mail className="w-4 h-4 text-brand-600" /> Recipients</h3>
          <p className="text-xs text-surface-500 mt-0.5">Everyone here gets this client's reports and alerts, in one email per client. Add your team, the client, or both.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {form.recipients.map((e) => (
            <span key={e} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full bg-surface-100 text-xs text-surface-700">
              {e}
              <button type="button" aria-label={`Remove ${e}`} onClick={() => set({ recipients: form.recipients.filter((x) => x !== e) })} className="p-0.5 rounded-full hover:bg-surface-200">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {!form.recipients.length && <span className="text-xs text-surface-400">No recipients yet.</span>}
        </div>
        <div className="flex gap-2">
          <input
            className="input flex-1"
            placeholder="name@company.com — paste several, separated by commas"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                addEmails(emailInput);
              }
            }}
            onBlur={() => emailInput.trim() && addEmails(emailInput)}
          />
          <button type="button" className="btn-secondary" onClick={() => addEmails(emailInput)}>Add</button>
        </div>
      </div>

      {/* Reports */}
      <div className="card p-5">
        <h3 className="text-sm font-semibold text-surface-900">Overview reports</h3>
        <p className="text-xs text-surface-500 mt-0.5 mb-3">Sessions, users, conversions, search clicks, impressions, CTR and position for each website, with the change, top countries and top pages.</p>
        <div className="divide-y divide-surface-100">
          {REPORTS.map((r) => (
            <div key={r.key} className="py-3 flex flex-wrap items-center gap-3">
              <Toggle checked={form[r.key]} onChange={(v) => set({ [r.key]: v })} label={`${r.label} report`} />
              <div className="flex-1 min-w-[200px]">
                <div className="text-sm font-medium text-surface-800">{r.label} report</div>
                <div className="text-xs text-surface-500">{r.when}{s.lastSent[r.period] ? ` Last sent for ${s.lastSent[r.period]}.` : ''}</div>
              </div>
              <button type="button" className="btn-secondary btn-sm" disabled={previewing} onClick={() => doPreview(r.period)}>
                <Eye className="w-3.5 h-3.5" /> Preview
              </button>
              <button type="button" className="btn-secondary btn-sm" disabled={sending || !s.emailConfigured} onClick={() => doSend(r.period)} title="Send this report now to the saved recipients">
                <Send className="w-3.5 h-3.5" /> Send now
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Alerts */}
      <div className="card p-5 space-y-3">
        <div className="flex items-start gap-3">
          <Toggle checked={form.alertsEnabled} onChange={(v) => set({ alertsEnabled: v })} label="Email alerts" />
          <div className="flex-1">
            <h3 className="text-sm font-semibold text-surface-900 flex items-center gap-2"><Siren className="w-4 h-4 text-rose-600" /> Email alerts</h3>
            <p className="text-xs text-surface-500 mt-0.5">
              Only for critical events, checked every hour. Each one is emailed once, with what it means and how to fix it. Page problems show up within about an hour or two; traffic changes depend on when Google, Bing and Clarity data arrives (1–3 days).
            </p>
          </div>
          <button type="button" className="btn-secondary btn-sm" disabled={checking} onClick={doCheck}>{checking ? 'Checking…' : 'Check now'}</button>
        </div>
        <div className={`grid sm:grid-cols-2 gap-2 ${form.alertsEnabled ? '' : 'opacity-50'}`}>
          {ALERTS.map((a) => (
            <label key={a.key} className="flex items-start gap-2 p-2.5 rounded-lg border border-surface-200 cursor-pointer hover:bg-surface-50">
              <input
                type="checkbox"
                className="mt-0.5"
                disabled={!form.alertsEnabled}
                checked={form.alertTypes.includes(a.key)}
                onChange={(e) => set({ alertTypes: e.target.checked ? [...form.alertTypes, a.key] : form.alertTypes.filter((x) => x !== a.key) })}
              />
              <span>
                <span className="block text-sm text-surface-800">{a.label}</span>
                <span className="block text-xs text-surface-500">{a.hint}</span>
              </span>
            </label>
          ))}
        </div>
        {alertCheck && (
          <div className="p-3 rounded-lg bg-surface-50 border border-surface-200 text-xs text-surface-700">
            {alertCheck.alerts.length ? (
              <>
                <div className="font-medium mb-1">{alertCheck.alerts.length} critical alert(s) right now (not sent by this check):</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {alertCheck.alerts.map((a) => (
                    <li key={a.key}>
                      <strong>{a.websiteName}:</strong> {a.text}
                      {a.meaning && <p className="mt-1"><strong>What it means{a.writtenBy ? ' (AI)' : ''}:</strong> {a.meaning}</p>}
                      {a.steps?.length > 0 && (
                        <ol className="list-decimal pl-4 mt-1 mb-2 space-y-0.5">
                          {a.steps.map((step) => <li key={step}>{step}</li>)}
                        </ol>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              'Nothing critical right now.'
            )}
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <button type="button" className="btn-primary" disabled={saving} onClick={submit}>{saving ? 'Saving…' : 'Save email settings'}</button>
      </div>

      <Modal isOpen={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.subject || "Preview"} maxWidth="max-w-6xl">
        {preview && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-surface-500">
                Generated {new Date(preview.generatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })} · {preview.writtenBy ? `AI summary by ${preview.writtenBy}` : 'Standard summary (no AI)'}
              </span>
              <button type="button" className="btn-secondary btn-sm" disabled={previewing || sending} onClick={doRegenerate} title="Write this email again from the latest data">
                <RefreshCw className={`w-3.5 h-3.5 ${previewing ? 'animate-spin' : ''}`} /> {previewing ? 'Regenerating…' : 'Regenerate'}
              </button>
            </div>
            <form onSubmit={doSendPreview} noValidate className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                inputMode="email"
                aria-label="Send this email to"
                className="input flex-1 min-w-[220px]"
                placeholder="Send to: name@company.com (separate several with commas)"
                value={sendTo}
                onChange={(e) => setSendTo(e.target.value)}
              />
              {s.recipients.length > 0 && (
                <button type="button" className="btn-secondary" onClick={() => setSendTo(s.recipients.join(', '))}>Use saved recipients ({s.recipients.length})</button>
              )}
              <button type="submit" className="btn-primary" disabled={sending || previewing || !s.emailConfigured} title={s.emailConfigured ? 'Send exactly the email shown below' : 'Set up email sending under Settings → Email first'}>
                <Send className="w-3.5 h-3.5" /> {sending ? 'Sending…' : 'Send this email'}
              </button>
            </form>
            {previewMsg && <p role="status" className={`text-xs ${previewMsg.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{previewMsg.text}</p>}
            <iframe title="Report preview" srcDoc={preview.html} sandbox="" className={`w-full h-[60vh] rounded border border-surface-200 bg-white ${previewing ? 'opacity-50' : ''}`} />
          </div>
        )}
      </Modal>
    </div>
  );
}
