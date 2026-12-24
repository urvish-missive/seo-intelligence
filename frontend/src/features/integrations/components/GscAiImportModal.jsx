// frontend/src/features/integrations/components/GscAiImportModal.jsx
// Upload Search Console's "Generative AI features" export by hand. Normally every
// Search Console sync fetches it; this is for websites that are not connected.
// Steps: pick the .zip (or its CSVs) → check the preview → save.

import React, { useRef, useState } from 'react';
import { Upload, Loader2, AlertTriangle, CheckCircle2, FileArchive, Info, Sparkles } from 'lucide-react';
import Modal from '../../../components/common/Modal.jsx';
import { useGetGscAiStatusQuery, usePreviewGscAiImportMutation, useImportGscAiMutation, useClearGscAiMutation } from '../../analytics/analyticsApi.js';
import { useConfirm } from '../../../components/common/ConfirmDialog.jsx';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d) => (d ? `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : '—');
const num = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString());
const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';

/** Zip → base64, CSV → text. */
async function readFile(f) {
  if (/\.zip$/i.test(f.name)) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { name: f.name, base64: btoa(bin) };
  }
  return { name: f.name, content: await f.text() };
}

export default function GscAiImportModal({ isOpen, onClose, workspaceId, websiteId, websiteName, websiteDomain, onImported }) {
  const confirm = useConfirm();
  const [clearAi, { isLoading: clearing }] = useClearGscAiMutation();
  const inputRef = useRef(null);
  const [files, setFiles] = useState(null);
  const [names, setNames] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const status = useGetGscAiStatusQuery({ workspaceId, websiteId }, { skip: !isOpen || !workspaceId || !websiteId });
  const [runPreview, { isLoading: previewing }] = usePreviewGscAiImportMutation();
  const [runImport, { isLoading: importing }] = useImportGscAiMutation();

  const reset = () => {
    setFiles(null);
    setNames([]);
    setPreview(null);
    setError(null);
    setDone(null);
  };
  const close = () => {
    reset();
    onClose();
  };

  const pick = async (list) => {
    reset();
    const chosen = [...list].filter((f) => /\.(zip|csv|tsv|txt)$/i.test(f.name));
    if (!chosen.length) {
      setError('Choose the .zip file from Search Console, or the CSV files inside it.');
      return;
    }
    try {
      const read = await Promise.all(chosen.map(readFile));
      setFiles(read);
      setNames(chosen.map((f) => f.name));
      const res = await runPreview({ workspaceId, websiteId, files: read }).unwrap();
      setPreview(res.data);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const save = async () => {
    setError(null);
    try {
      const res = await runImport({ workspaceId, websiteId, files }).unwrap();
      // The save refreshes the status and charts by itself (it invalidates
      // their cached data), so nothing needs to be refetched by hand here
      setDone(res.data);
      setPreview(null);
      onImported?.();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const s = status.data?.data;

  return (
    <Modal isOpen={isOpen} onClose={close} title={`Upload Search Console AI data${websiteName ? ` · ${websiteName}` : ''}`} maxWidth="max-w-2xl">
      <div className="space-y-4">
        {/* Why + how */}
        <div className="rounded-xl bg-surface-50 border border-surface-200 p-3.5 text-xs text-surface-600 space-y-2">
          <p className="flex items-center gap-1.5 font-semibold text-surface-900">
            <Sparkles className="w-4 h-4 text-brand-600" />
            Generative AI features (AI Overviews and AI Mode)
          </p>
          <p>This data is fetched automatically with every Search Console sync. Upload it by hand only if a website is not connected:</p>
          <ol className="list-decimal list-inside space-y-0.5 pl-1">
            <li>
              In <strong>Search Console → Performance → Generative AI features</strong>, choose a period (<strong>More → Last 16 months</strong> the first time).
            </li>
            <li>
              Click <strong>EXPORT → Download CSV</strong>, then drop the downloaded <strong>.zip</strong> below. No need to unzip it.
            </li>
            <li>After that, upload the last 3 months once a month. Days already saved are replaced, never doubled.</li>
          </ol>
        </div>

        {/* Current status */}
        {s?.hasData && (
          <p className={`text-xs flex flex-wrap items-center gap-1.5 ${s.due ? 'text-amber-700' : 'text-surface-500'}`}>
            <Info className="w-3.5 h-3.5" />
            Saved so far: {day(s.from)} – {day(s.to)} ({num(s.days)} days). Last upload {s.daysSinceUpload === 0 ? 'today' : `${s.daysSinceUpload} days ago`}
            {s.due ? ' — time for a new one.' : '.'}
            <button
              type="button"
              className="ml-auto text-rose-600 hover:underline disabled:opacity-50"
              disabled={clearing}
              onClick={async () => {
                const ok = await confirm({
                  title: 'Remove uploaded AI data?',
                  message: `This deletes all ${num(s.days)} days of Search Console AI data uploaded for ${websiteName || 'this website'}. You can upload the export again afterwards.`,
                  confirmText: 'Remove',
                  tone: 'danger',
                });
                if (!ok) return;
                try {
                  await clearAi({ workspaceId, websiteId }).unwrap();
                  reset();
                } catch (e) {
                  setError(errorText(e));
                }
              }}
            >
              Remove uploaded AI data
            </button>
          </p>
        )}

        <p className="text-sm text-surface-700">
          Uploading to: <strong className="text-surface-900">{websiteName}</strong>
          {websiteDomain ? <span className="text-surface-500"> ({websiteDomain})</span> : null}. Make sure the export is from this website&apos;s Search Console property.
        </p>

        {/* Drop zone */}
        {!done && (
          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => e.key === 'Enter' && inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              pick(e.dataTransfer.files);
            }}
            className={`rounded-xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${
              dragOver ? 'border-brand-400 bg-brand-50' : 'border-surface-200 hover:border-surface-300 hover:bg-surface-50'
            }`}
          >
            <input ref={inputRef} type="file" accept=".zip,.csv" multiple className="hidden" onChange={(e) => pick(e.target.files)} />
            {previewing ? (
              <p className="flex items-center justify-center gap-2 text-sm text-surface-600">
                <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
                Reading the export…
              </p>
            ) : (
              <>
                <Upload className="w-6 h-6 text-surface-400 mx-auto" />
                <p className="text-sm font-medium text-surface-800 mt-2">{names.length ? names.join(', ') : 'Drop the Search Console export here, or click to choose'}</p>
                <p className="text-2xs text-surface-500 mt-0.5">.zip from Search Console, or the CSV files inside it</p>
              </>
            )}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700 flex gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            {error}
          </div>
        )}

        {/* Preview */}
        {preview && (
          <div className="space-y-3">
            {preview.wrongWebsite && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800 flex gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-600" />
                <span>
                  <strong>Wrong website.</strong> This export is for <strong>{preview.wrongWebsite.exportFor}</strong>, but you&apos;re uploading to{' '}
                  <strong>{preview.wrongWebsite.uploadingTo}</strong>. Close this, choose {preview.wrongWebsite.exportFor} as the website, and upload it there.
                </span>
              </div>
            )}
            {preview.looksLikeRegular && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                <span>
                  <strong>This looks like the normal Performance report, not Generative AI features.</strong> Its clicks ({num(preview.clicks)}) match all
                  your Google clicks for these days ({num(preview.regular?.clicks)}). Export from <strong>Performance → Generative AI features</strong> instead.
                </span>
              </div>
            )}
            <div className="rounded-xl border border-surface-200 p-4">
              <p className="flex items-center gap-1.5 text-xs text-surface-500 mb-3">
                <FileArchive className="w-3.5 h-3.5" />
                Read from {preview.file}
                {preview.skipped?.length ? ` · other files not needed: ${preview.skipped.join(', ')}` : ''}
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">Period</p>
                  <p className="text-sm font-semibold text-surface-900">
                    {day(preview.from)} – {day(preview.to)}
                  </p>
                  <p className="text-2xs text-surface-500">{num(preview.days)} days</p>
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">AI clicks</p>
                  <p className="text-lg font-semibold tabular-nums text-surface-900">{num(preview.clicks)}</p>
                  {preview.aiShareOfClicks !== null && <p className="text-2xs text-surface-500">{preview.aiShareOfClicks}% of all Google clicks</p>}
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">AI impressions</p>
                  <p className="text-lg font-semibold tabular-nums text-surface-900">{num(preview.impressions)}</p>
                </div>
                <div>
                  <p className="text-2xs uppercase tracking-wider text-surface-400 font-semibold">AI CTR</p>
                  <p className="text-lg font-semibold tabular-nums text-surface-900">{preview.ctr ?? '—'}%</p>
                </div>
              </div>
              {preview.filters?.length > 0 && <p className="mt-3 text-2xs text-surface-500">Export filters: {preview.filters.join(' · ')}</p>}
              {preview.replacesDays > 0 && <p className="mt-1 text-2xs text-surface-500">{num(preview.replacesDays)} of these days are already saved and will be replaced.</p>}
              {preview.badRows > 0 && <p className="mt-1 text-2xs text-amber-700">{num(preview.badRows)} rows were skipped because they had no valid date or number.</p>}
            </div>
          </div>
        )}

        {done && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-900 flex gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            <span>
              Saved {num(done.saved)} days ({day(done.from)} – {day(done.to)}): {num(done.clicks)} AI clicks and {num(done.impressions)} AI impressions. They now show in
              Compare Tool under Search Console → AI clicks, AI impressions and AI CTR.
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-surface-100">
          {done ? (
            <button type="button" className="btn-primary btn-sm" onClick={close}>
              Done
            </button>
          ) : (
            <>
              <button type="button" className="btn-secondary btn-sm" onClick={close}>
                Cancel
              </button>
              <button type="button" className="btn-primary btn-sm" disabled={!preview || importing || !!preview?.wrongWebsite} onClick={save}>
                {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {preview?.looksLikeRegular ? 'Save anyway' : 'Save AI data'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
