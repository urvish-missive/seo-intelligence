// frontend/src/pages/blog/BlogStudioPage.jsx
// Blog Studio: the AI suggests topics from the website's search data, writes outlines
// for the ones you approve, then the full blog. You decide at every step.

import React, { useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Check, ChevronDown, Copy, Download, Image, Lightbulb, Loader2, MousePointerClick, PenLine, RefreshCw, RotateCcw, Search, Sparkles, Table2, Trash2 } from 'lucide-react';
import { selectActiveWorkspace, selectCurrentRole } from '../../features/auth/authSlice.js';
import { useClientWebsites } from '../../features/clients/clientFilterSlice.js';
import { useConfirm } from '../../components/common/ConfirmDialog.jsx';
import EmptyState from '../../components/common/EmptyState.jsx';
import {
  useChangeBlogOutlineMutation,
  useCheckBlogGoogleMutation,
  useDeleteBlogPostMutation,
  useFindBlogTopicsMutation,
  useGetBlogPostQuery,
  useGetBlogPostsQuery,
  useMakeBlogOutlinesMutation,
  useUpdateBlogPostMutation,
  useWriteBlogMutation,
} from '../../features/blog/blogApi.js';
import OutlineEditor from '../../features/blog/OutlineEditor.jsx';
import { markdownToHtml, visualsToAdd } from '../../features/blog/blogHtml.js';

const POLL_MS = 4000;
const errorText = (e) => e?.data?.error?.message || e?.data?.message || e?.message || 'Something went wrong.';
const num = (v) => Number(v || 0).toLocaleString('en-US');
const isBusy = (p) => p?.status === 'outlining' || p?.status === 'writing';
const TABS = [
  { id: 'topics', label: 'Topics', statuses: ['topic'], empty: 'No topics waiting. Find topics to get new ideas.' },
  { id: 'outlines', label: 'Outlines', statuses: ['outlining', 'outlined'], empty: 'No outlines yet. Approve a topic to get them.' },
  { id: 'drafts', label: 'Drafts', statuses: ['writing', 'draft'], empty: 'No drafts yet. Choose an outline to have the blog written.' },
  { id: 'approved', label: 'Approved', statuses: ['approved'], empty: 'No approved blogs yet.' },
  { id: 'rejected', label: 'Rejected', statuses: ['rejected'], empty: 'Nothing rejected.' },
];
const BADGE = {
  topic: ['badge-gray', 'Waiting for you'],
  outlining: ['badge-blue', 'Making outlines…'],
  outlined: ['badge-yellow', 'Choose an outline'],
  writing: ['badge-blue', 'Writing…'],
  draft: ['badge-yellow', 'Review draft'],
  approved: ['badge-green', 'Approved'],
  rejected: ['badge-red', 'Rejected'],
};
const ARTICLE = [
  'text-sm leading-relaxed text-surface-800 break-words',
  '[&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-surface-900 [&_h2]:mt-7 [&_h2]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:text-surface-900 [&_h3]:mt-5 [&_h3]:mb-1.5',
  '[&_p]:my-3 [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-1 [&_a]:text-brand-600 [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-surface-200 [&_blockquote]:pl-3',
  '[&_table]:block [&_table]:overflow-x-auto [&_table]:my-4 [&_th]:text-left [&_th]:bg-surface-50 [&_th]:font-semibold [&_th]:px-3 [&_th]:py-2 [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_td]:border [&_th]:border-surface-200 [&_td]:border-surface-200',
  '[&_blockquote]:my-5 [&_.blog-note]:border-amber-400 [&_.blog-note]:bg-amber-50 [&_.blog-note]:px-4 [&_.blog-note]:py-1 [&_.blog-cta]:border-brand-600 [&_.blog-cta]:bg-brand-50 [&_.blog-cta]:px-4 [&_.blog-cta]:py-1',
  '[&_.blog-visual]:border [&_.blog-visual]:border-dashed [&_.blog-visual]:border-surface-400 [&_.blog-visual]:bg-surface-50 [&_.blog-visual]:rounded-lg [&_.blog-visual]:px-4 [&_.blog-visual]:py-1',
].join(' ');

function ErrorNote({ children }) {
  if (!children) return null;
  return (
    <div role="alert" className="flex gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800">
      <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function Working({ children }) {
  return (
    <div role="status" className="card p-5 flex items-center gap-3 text-sm text-surface-700">
      <Loader2 className="w-5 h-5 animate-spin text-brand-600 flex-shrink-0" />
      {children}
    </div>
  );
}

/** Warns before you pay for a blog that would compete with a page you already have. */
function SimilarPages({ post, links = false }) {
  const similar = post.evidence[0]?.similar || [];
  if (!similar.length) return null;
  const path = (u) => u.replace(/^https?:\/\/[^/]+/, '') || '/';
  return (
    <span className="block text-xs text-amber-700 mt-1.5">
      You may already have a page on this, so updating it could be better:{' '}
      {similar.map((u, i) => (
        <React.Fragment key={u}>
          {i > 0 && ', '}
          {links ? <a href={u} target="_blank" rel="noopener noreferrer" className="underline text-amber-800">{path(u)}</a> : path(u)}
        </React.Fragment>
      ))}
    </span>
  );
}

/** "Seen 1,200 times on Google in 90 days, average position 14.2" */
const seen = (q) => `Seen ${num(q.impressions)} times on ${q.source} in 90 days, average position ${q.position}`;

/** Ask first, then delete for good. Returns true when it is gone. */
function useDeleteBlog() {
  const confirm = useConfirm();
  const [remove, state] = useDeleteBlogPostMutation();
  const ask = async (args, post) => {
    const message = post.status === 'topic'
      ? `"${post.title}" is removed for good. The AI may suggest it again later; use Reject if you never want to see it again.`
      : `"${post.title}" is removed for good, with its outlines${post.words > 0 ? ' and blog text' : ''}. This cannot be undone.`;
    if (!(await confirm({ title: post.words > 0 ? 'Delete this blog?' : 'Delete this topic?', message, confirmText: 'Delete', tone: 'danger' }))) return false;
    return !(await remove(args)).error;
  };
  return [ask, state];
}

// ─── List ──────────────────────────────────────────────────────────────────

function PostRow({ post, canEdit, onOpen, onEdit, onDelete, onApprove, onReject, pending }) {
  const [badge, label] = BADGE[post.status] || BADGE.topic;
  const main = post.evidence[0];
  return (
    <li className="p-4 flex flex-col sm:flex-row sm:items-start gap-3 hover:bg-surface-50">
      <button type="button" onClick={onOpen} className="flex-1 min-w-0 text-left">
        <span className="block text-sm font-semibold text-surface-900">{post.title}</span>
        <span className="block text-xs text-surface-500 mt-1">
          <span className="font-medium text-surface-700">{post.keyword}</span>
          {main && <> · {seen(main)}</>}
        </span>
        {post.status === 'topic' && post.reason && <span className="block text-xs text-surface-600 mt-1.5">{post.reason}</span>}
        {post.status === 'topic' && <SimilarPages post={post} />}
        {post.words > 0 && <span className="block text-xs text-surface-500 mt-1.5">{num(post.words)} words</span>}
        {post.error && <span className="block text-xs text-rose-700 mt-1.5">{post.error}</span>}
      </button>
      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
        {post.status === 'topic' && canEdit ? (
          <>
            <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={onApprove}>
              <Check className="w-4 h-4" /> Approve
            </button>
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={onReject}>
              Reject
            </button>
          </>
        ) : (
          <>
            <span className={badge}>{label}</span>
            <button type="button" className="btn-secondary btn-sm" onClick={onOpen}>
              Open
            </button>
          </>
        )}
        {canEdit && ['topic', 'outlined', 'draft'].includes(post.status) && (
          <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={onEdit}>
            <PenLine className="w-4 h-4" /> Edit
          </button>
        )}
        {canEdit && !isBusy(post) && (
          <button type="button" className="btn-ghost btn-sm text-rose-700" disabled={pending} onClick={onDelete} aria-label={`Delete ${post.title}`} title="Delete">
            <Trash2 className="w-4 h-4" />
          </button>
        )}
      </div>
    </li>
  );
}

// ─── One blog ──────────────────────────────────────────────────────────────

function GoogleCheck({ post, canEdit, args }) {
  const [check, { isLoading, error }] = useCheckBlogGoogleMutation();
  const r = post.research;
  return (
    <details className="card" open={!!r || isLoading || !!error}>
      <summary className="px-4 py-3 text-sm font-semibold text-surface-900 cursor-pointer">What Google shows now (optional)</summary>
      <div className="px-4 pb-4 space-y-3">
        <p className="text-xs text-surface-500">For your own reading. Google does not allow its search answers to be reused in new content, so the writer does not see this. Needs a paid Gemini key.</p>
        {canEdit && (
          <button type="button" className="btn-secondary btn-sm" disabled={isLoading} onClick={() => check(args)}>
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />} {r ? 'Check again' : 'Check Google'}
          </button>
        )}
        {error && <ErrorNote>{errorText(error)}</ErrorNote>}
        {r && (
          <>
            <div className={ARTICLE} dangerouslySetInnerHTML={{ __html: markdownToHtml(r.text) }} />
            {r.suggestions.map((html, i) => (
              // Google's own search suggestions, shown as it sends them, without scripts
              <iframe key={i} title="Google search suggestions" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={`<base target="_blank">${html}`} className="w-full h-16 border-0" />
            ))}
            {r.sources.length > 0 && (
              <ul className="text-xs space-y-1">
                {r.sources.map((s) => (
                  <li key={s.url} className="truncate">
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-brand-600 hover:underline">{s.title}</a>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </details>
  );
}

function Notes({ post, canEdit, args }) {
  const [text, setText] = useState(post.notes || '');
  const [update, { isLoading, error }] = useUpdateBlogPostMutation();
  const changed = text !== (post.notes || '');
  return (
    <div className="card p-4 space-y-2">
      <label htmlFor="blog-notes" className="block text-sm font-semibold text-surface-900">
        Your facts and examples (optional)
      </label>
      <p className="text-xs text-surface-500">Client examples, real numbers, product details, tone. The writer uses these, and they make the blog better than generic AI text.</p>
      <textarea id="blog-notes" className="input min-h-[90px]" maxLength={10000} value={text} disabled={!canEdit} onChange={(e) => setText(e.target.value)} />
      {error && <ErrorNote>{errorText(error)}</ErrorNote>}
      {canEdit && changed && (
        <button type="button" className="btn-secondary btn-sm" disabled={isLoading} onClick={() => update({ ...args, notes: text })}>
          {isLoading && <Loader2 className="w-4 h-4 animate-spin" />} Save notes
        </button>
      )}
      {changed && <p className="text-xs text-amber-700">Save your notes before the next step, so the writer sees them.</p>}
    </div>
  );
}

const EXTRAS = {
  table: [Table2, 'Table'],
  visual: [Image, 'Visual graphic'],
  note: [Lightbulb, 'Note'],
  cta: [MousePointerClick, 'CTA'],
};
const pathOf = (url) => String(url || '').replace(/^https?:\/\/[^/]+/, '') || '/';

/** A planned table, graphic, note or CTA */
function Extra({ item }) {
  const [Icon, label] = EXTRAS[item.type] || EXTRAS.note;
  return (
    <span className="flex gap-2 mt-1.5 px-2.5 py-1.5 rounded-md bg-surface-50 border border-surface-200 text-xs text-surface-600">
      <Icon className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-brand-600" aria-hidden="true" />
      <span className="min-w-0 break-words">
        <strong className="text-surface-900">{label}{item.title ? ': ' : ''}</strong>
        {item.title && <span className="text-surface-900">{item.title}</span>}
        {item.kind && <> ({item.kind})</>}
        {item.columns && <span className="block">Columns: {item.columns.join(' | ')}</span>}
        {item.detail && <span className="block">{item.detail}</span>}
        {item.type === 'cta' && <span className="block">Button: {item.button}{item.url && <> → {pathOf(item.url)}</>}</span>}
      </span>
    </span>
  );
}

function Outlines({ post, canEdit, onWrite, pending, args, onDirty }) {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(null);
  const [change, { isLoading, error }] = useChangeBlogOutlineMutation();
  const save = async (index, outline) => {
    const res = await change({ ...args, index, was: post.outlines[index].title, outline });
    if (!res.error) setEditing(null);
  };
  const remove = async (index) => {
    const last = post.outlines.length === 1 && !post.article;
    const message = `"${post.outlines[index].title}" is removed for good.${last ? ' It is the last outline, so the topic goes back to Topics.' : ''}`;
    if (await confirm({ title: 'Delete this outline?', message, confirmText: 'Delete', tone: 'danger' })) save(index, null);
  };
  const cancel = async (changed) => {
    if (changed && !(await confirm({ title: 'Discard your changes?', message: 'Your changes to this outline are not saved.', confirmText: 'Discard' }))) return;
    setEditing(null);
  };
  const locked = pending || isLoading || editing !== null;
  return (
    <>
    {error && <div className="mb-4"><ErrorNote>{errorText(error)}</ErrorNote></div>}
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {post.outlines.map((o, i) => (editing === i ? (
        <section key={i} className="card p-4 lg:col-span-2">
          <OutlineEditor outline={o} saving={isLoading} onSave={(next) => save(i, next)} onCancel={cancel} onDirty={onDirty} />
        </section>
      ) : (
        <section key={i} className={`card p-4 flex flex-col gap-3 ${post.chosenOutline === i ? 'ring-2 ring-brand-500' : ''}`}>
          <div>
            <span className="badge-blue">{o.name || `Outline ${i + 1}`}</span>
            <h3 className="text-base font-semibold text-surface-900 mt-2">{o.title}</h3>
            <p className="text-xs text-surface-600 mt-1">{o.angle}</p>
          </div>
          {o.keyTakeaways?.length > 0 && (
            <div className="text-xs text-surface-600">
              <strong className="text-surface-900">Key takeaways</strong>
              <ul className="list-disc pl-5 mt-1 space-y-0.5">{o.keyTakeaways.map((k) => <li key={k}>{k}</li>)}</ul>
            </div>
          )}
          <ol className="list-decimal pl-5 space-y-3 text-sm text-surface-900 flex-1">
            {o.sections.map((s, k) => (
              <li key={k}>
                <span className="font-medium">{s.heading}</span>
                <span className="block text-xs text-surface-500 mt-0.5">{s.points.join(' · ')}</span>
                {s.subheadings?.length > 0 && (
                  <ul className="list-disc pl-4 mt-1 text-xs text-surface-800">{s.subheadings.map((h) => <li key={h}>{h}</li>)}</ul>
                )}
                {s.extras?.map((x) => <Extra key={x.id} item={x} />)}
              </li>
            ))}
          </ol>
          {o.faqs.length > 0 && (
            <div className="text-xs text-surface-600">
              <strong className="text-surface-900">FAQs</strong>
              <ul className="list-disc pl-5 mt-1 space-y-0.5">{o.faqs.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          {o.finalCta && (
            <div className="text-xs text-surface-600">
              <strong className="text-surface-900">At the end</strong>
              <Extra item={o.finalCta} />
            </div>
          )}
          {o.links.length > 0 && <p className="text-xs text-surface-600 break-words"><strong>Links to:</strong> {o.links.map(pathOf).join(', ')}</p>}
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-primary btn-sm" disabled={locked} onClick={() => onWrite(i)}>
                <Sparkles className="w-4 h-4" /> {post.article ? 'Rewrite with this outline' : 'Approve and write blog'}
              </button>
              <button type="button" className="btn-secondary btn-sm" disabled={locked} onClick={() => setEditing(i)}>
                <PenLine className="w-4 h-4" /> Edit
              </button>
              <button type="button" className="btn-ghost btn-sm text-rose-700" disabled={locked} onClick={() => remove(i)}>
                <Trash2 className="w-4 h-4" /> Delete
              </button>
            </div>
          )}
        </section>
      )))}
    </div>
    </>
  );
}

const FIELDS = ['title', 'metaTitle', 'metaDescription', 'slug', 'article'];

/** The topic's title, changed in place before there is a blog. */
function TitleEditor({ post, args, onDone }) {
  const [title, setTitle] = useState(post.title);
  const [update, { isLoading, error }] = useUpdateBlogPostMutation();
  const save = async (e) => {
    e.preventDefault();
    if (!(await update({ ...args, title })).error) onDone();
  };
  return (
    <form onSubmit={save} className="w-full space-y-2">
      <input className="input" aria-label="Topic title" maxLength={300} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
      <p className="text-xs text-surface-500">The next outlines use this title. Outlines you already have keep their own.</p>
      {error && <ErrorNote>{errorText(error)}</ErrorNote>}
      <div className="flex gap-2">
        <button type="submit" className="btn-primary btn-sm" disabled={isLoading || !title.trim() || title === post.title}>Save title</button>
        <button type="button" className="btn-secondary btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

function Article({ post, canEdit, args, onDirty, startEditing }) {
  const fromPost = () => Object.fromEntries(FIELDS.map((k) => [k, post[k] || '']));
  const [form, setForm] = useState(fromPost);
  const [editing, setEditing] = useState(startEditing && post.status === 'draft' && canEdit);
  const [copied, setCopied] = useState('');
  const [update, { isLoading, error }] = useUpdateBlogPostMutation();
  const html = useMemo(() => markdownToHtml(form.article), [form.article]);
  const visuals = visualsToAdd(form.article);
  const changed = FIELDS.some((k) => form[k] !== (post[k] || ''));
  const draft = post.status === 'draft' && canEdit;
  useEffect(() => onDirty(changed), [changed]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (extra = {}) => {
    const body = changed ? form : {};
    const res = await update({ ...args, ...body, ...extra });
    if (res.data) {
      const p = res.data.data;
      setForm(Object.fromEntries(FIELDS.map((k) => [k, p[k] || ''])));
      setEditing(false);
    }
  };
  const copy = async () => {
    try {
      // Formatted text for the WordPress editor, HTML code as the plain version
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([html], { type: 'text/plain' }) })]);
      setCopied('Copied');
    } catch {
      setCopied('Copy failed');
    }
    setTimeout(() => setCopied(''), 2500);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`# ${form.title}\n\n${form.article}\n`], { type: 'text/markdown' }));
    Object.assign(document.createElement('a'), { href: url, download: `${form.slug || 'blog'}.md` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const field = (key, label, limit) => (
    <label className="block">
      <span className="flex justify-between text-xs font-medium text-surface-700 mb-1">
        {label}
        {limit && <span className={form[key].length > limit ? 'text-amber-700' : 'text-surface-400'}>{form[key].length}/{limit}</span>}
      </span>
      <input className="input" value={form[key]} disabled={!draft} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
    </label>
  );

  return (
    <div className="space-y-4">
      {post.checks.length > 0 && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
          <p className="font-semibold">Check these before you approve ({post.checks.length})</p>
          <p className="text-xs mt-0.5">They quote outside sources, or contain figures that are not on the website or in your notes. Confirm, change or remove them.</p>
          <ul className="list-disc pl-5 mt-2 space-y-1 text-xs">{post.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
      {visuals > 0 && (
        <div className="p-4 rounded-lg bg-brand-50 border border-brand-200 text-sm text-surface-800 flex gap-2">
          <Image className="w-4 h-4 flex-shrink-0 mt-0.5 text-brand-600" aria-hidden="true" />
          <span>
            <strong>{visuals} {visuals === 1 ? 'graphic' : 'graphics'} to add.</strong> Each dashed box says what to draw. Replace the box with the finished image in WordPress before you publish.
          </span>
        </div>
      )}
      <div className="card p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
        {field('title', 'Blog title')}
        {field('slug', 'Page address (slug)')}
        {field('metaTitle', 'Meta title', 60)}
        {field('metaDescription', 'Meta description', 155)}
      </div>
      <div className="card">
        <div className="px-4 py-3 border-b border-surface-100 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-surface-900">Blog · {num(post.words)} words</span>
          <div className="flex flex-wrap gap-2">
            {draft && (
              <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing((e) => !e)}>
                {editing ? 'Preview' : 'Edit text'}
              </button>
            )}
            <button type="button" className="btn-secondary btn-sm" onClick={copy}>
              <Copy className="w-4 h-4" /> {copied || 'Copy for WordPress'}
            </button>
            <button type="button" className="btn-secondary btn-sm" onClick={download}>
              <Download className="w-4 h-4" /> Download
            </button>
          </div>
        </div>
        {editing ? (
          <textarea aria-label="Blog text" className="input border-0 rounded-t-none min-h-[60vh] font-mono text-xs leading-relaxed" value={form.article} onChange={(e) => setForm((f) => ({ ...f, article: e.target.value }))} />
        ) : (
          <div className="px-4 sm:px-8 py-5 max-w-3xl">
            <h2 className="text-2xl font-bold text-surface-900">{form.title}</h2>
            <div className={ARTICLE} dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        )}
      </div>
      {error && <ErrorNote>{errorText(error)}</ErrorNote>}
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {draft && changed && (
            <button type="button" className="btn-secondary btn-sm" disabled={isLoading} onClick={() => save()}>
              Save changes
            </button>
          )}
          {draft && (
            <button type="button" className="btn-primary btn-sm" disabled={isLoading} onClick={() => save({ status: 'approved' })}>
              {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />} {changed ? 'Save and approve blog' : 'Approve blog'}
            </button>
          )}
          {post.status === 'approved' && (
            <button type="button" className="btn-secondary btn-sm" disabled={isLoading} onClick={() => save({ status: 'draft' })}>
              <RotateCcw className="w-4 h-4" /> Reopen to edit
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function PostDetail({ args, canEdit, onBack, startEditing }) {
  const confirm = useConfirm();
  const [poll, setPoll] = useState(0);
  const { data, error, isLoading } = useGetBlogPostQuery(args, { pollingInterval: poll });
  const post = data?.data;
  const [outlines, outlinesState] = useMakeBlogOutlinesMutation();
  const [write, writeState] = useWriteBlogMutation();
  const [update, updateState] = useUpdateBlogPostMutation();
  const [articleDirty, setDirty] = useState(false);
  const [outlineDirty, setOutlineDirty] = useState(false);
  const dirty = articleDirty || outlineDirty;
  const [editTitle, setEditTitle] = useState(startEditing);
  const [remove, removeState] = useDeleteBlog();
  useEffect(() => setPoll(isBusy(post) ? POLL_MS : 0), [post?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const back = async () => {
    if (dirty && !(await confirm({ title: 'Leave without saving?', message: 'Your changes to this blog are not saved.', confirmText: 'Leave' }))) return;
    onBack();
  };
  const startWriting = async (outline) => {
    if (post.article && !(await confirm({ title: 'Write this blog again?', message: 'The new text replaces the current draft, including your edits.', confirmText: 'Write again' }))) return;
    write({ ...args, outline });
  };
  const pending = outlinesState.isLoading || writeState.isLoading || updateState.isLoading || removeState.isLoading;
  const actionError = outlinesState.error || writeState.error || updateState.error || removeState.error;
  const early = ['topic', 'outlined'].includes(post?.status) && canEdit;
  const [badge, label] = BADGE[post?.status] || BADGE.topic;

  return (
    <div className="space-y-4">
      <button type="button" className="btn-ghost btn-sm" onClick={back}>
        <ArrowLeft className="w-4 h-4" /> All blogs
      </button>
      {isLoading && <Working>Loading…</Working>}
      {error && !post && <ErrorNote>{errorText(error)}</ErrorNote>}
      {post && (
        <>
          <div className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              {early && editTitle ? <TitleEditor post={post} args={args} onDone={() => setEditTitle(false)} /> : <h2 className="text-lg font-semibold text-surface-900 min-w-0">{post.title}</h2>}
              <div className="flex flex-wrap items-center gap-2">
                <span className={badge}>{label}</span>
                {early && !editTitle && (
                  <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => setEditTitle(true)}>
                    <PenLine className="w-4 h-4" /> Edit title
                  </button>
                )}
                {canEdit && !isBusy(post) && (
                  <button type="button" className="btn-ghost btn-sm text-rose-700" disabled={pending} onClick={async () => { if (await remove(args, post)) onBack(); }}>
                    <Trash2 className="w-4 h-4" /> Delete
                  </button>
                )}
              </div>
            </div>
            {post.reason && <p className="text-sm text-surface-600 mt-1">{post.reason}</p>}
            <ul className="mt-3 space-y-1 text-xs text-surface-600">
              {post.evidence.map((q, i) => (
                <li key={q.query}>
                  <span className="font-medium text-surface-800">{q.query}</span> · {seen(q)}{i === 0 && post.evidence.length > 1 ? ' (main search)' : ''}
                </li>
              ))}
            </ul>
            <SimilarPages post={post} links />
            {post.costUsd > 0 && (
              <p className="text-xs text-surface-400 mt-3" title={`${num(post.inputTokens)} tokens in, ${num(post.outputTokens)} out`}>
                Estimated AI cost so far: ${post.costUsd.toFixed(3)} ({post.model})
              </p>
            )}
          </div>

          <ErrorNote>{post.error || (actionError && errorText(actionError))}</ErrorNote>
          {post.status === 'outlining' && <Working>Making 4 outlines. This takes one to three minutes; you can leave this page.</Working>}
          {post.status === 'writing' && <Working>Writing the full blog, a few sections at a time. This can take up to 10 minutes; you can leave this page.</Working>}

          {!isBusy(post) && post.status !== 'approved' && post.status !== 'rejected' && <Notes key={post.id} post={post} canEdit={canEdit} args={args} />}

          {canEdit && post.status === 'topic' && (
            <div className="flex gap-2">
              <button type="button" className="btn-primary btn-sm" disabled={pending} onClick={() => outlines(args)}>
                <Check className="w-4 h-4" /> Approve and make outlines
              </button>
              <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => update({ ...args, status: 'rejected' })}>
                Reject
              </button>
            </div>
          )}

          {post.status === 'outlined' && (
            <>
              <Outlines post={post} canEdit={canEdit} onWrite={startWriting} pending={pending} args={args} onDirty={setOutlineDirty} />
              {canEdit && !outlineDirty && (
                <div className="flex gap-2">
                  <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => outlines(args)}>
                    <RefreshCw className="w-4 h-4" /> Make new outlines
                  </button>
                  <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => update({ ...args, status: 'rejected' })}>
                    Reject topic
                  </button>
                </div>
              )}
            </>
          )}

          {(post.status === 'draft' || post.status === 'approved') && (
            <>
              <Article key={`${post.id}-${post.inputTokens}`} post={post} canEdit={canEdit} args={args} onDirty={setDirty} startEditing={startEditing} />
              {post.status === 'draft' && canEdit && (
                <details className="group">
                  <summary className="text-sm font-medium text-surface-700 cursor-pointer inline-flex items-center gap-1">
                    <ChevronDown className="w-4 h-4 -rotate-90 group-open:rotate-0" /> Not happy with it? Write again from an outline
                  </summary>
                  <div className="mt-3">
                    <Outlines post={post} canEdit={canEdit} onWrite={startWriting} pending={pending} args={args} onDirty={setOutlineDirty} />
                  </div>
                </details>
              )}
            </>
          )}

          {post.status === 'rejected' && canEdit && (
            <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => update({ ...args, status: post.article ? 'draft' : post.outlines.length ? 'outlined' : 'topic' })}>
              <RotateCcw className="w-4 h-4" /> Bring back
            </button>
          )}
          {!isBusy(post) && post.status !== 'rejected' && <GoogleCheck post={post} canEdit={canEdit} args={args} />}
        </>
      )}
    </div>
  );
}

// ─── Page ──────────────────────────────────────────────────────────────────

export default function BlogStudioPage() {
  const workspaceId = useSelector(selectActiveWorkspace)?.id;
  const role = useSelector(selectCurrentRole);
  const canEdit = ['super_admin', 'SUPER_ADMIN'].includes(role?.slug || role);
  const [params, setParams] = useSearchParams();
  const { websites } = useClientWebsites(workspaceId);
  const websiteId = websites.some((w) => w.id === params.get('site')) ? params.get('site') : websites[0]?.id || '';
  const postId = params.get('post');
  const go = (next) => setParams(Object.fromEntries(Object.entries({ site: websiteId, ...next }).filter(([, v]) => v)));

  const [tab, setTab] = useState(null);
  const [poll, setPoll] = useState(0);
  const q = useGetBlogPostsQuery({ workspaceId, websiteId }, { skip: !workspaceId || !websiteId, pollingInterval: poll });
  const d = q.currentData?.data;
  const busy = !!d && (d.finding.busy || d.posts.some(isBusy));
  useEffect(() => setPoll(busy && !postId ? POLL_MS : 0), [busy, postId]);

  const [find, findState] = useFindBlogTopicsMutation();
  const [outlines, outlinesState] = useMakeBlogOutlinesMutation();
  const [update, updateState] = useUpdateBlogPostMutation();
  const [remove, removeState] = useDeleteBlog();
  const count = (t) => d?.posts.filter((p) => t.statuses.includes(p.status)).length || 0;
  const current = TABS.find((t) => t.id === tab) || TABS.find((t) => t.id !== 'rejected' && count(t)) || TABS[0];
  const posts = d?.posts.filter((p) => current.statuses.includes(p.status)) || [];
  const failed = d?.posts.filter((p) => p.error && !current.statuses.includes(p.status)) || [];
  const args = { workspaceId, websiteId };
  const pending = outlinesState.isLoading || updateState.isLoading || removeState.isLoading;
  const actionError = findState.error || outlinesState.error || updateState.error || removeState.error;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-surface-900 flex items-center gap-2">
            <PenLine className="w-5 h-5 text-brand-600" /> Blog Studio
          </h1>
          <p className="text-sm text-surface-500 mt-1">AI finds topics in your search data, makes outlines and writes the blog. You approve each step. Nothing is published automatically.</p>
        </div>
        {!postId && (
          <select className="input w-full sm:w-72" value={websiteId} onChange={(e) => { setTab(null); go({ site: e.target.value }); }} disabled={!websites.length} aria-label="Website">
            {!websites.length && <option value="">No websites yet</option>}
            {websites.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.domain})</option>)}
          </select>
        )}
      </div>

      {postId && workspaceId && websiteId ? (
        <PostDetail key={postId} args={{ ...args, postId }} canEdit={canEdit} onBack={() => go({})} startEditing={params.get('edit') === '1'} />
      ) : (
        <>
          {d && !d.configured && <ErrorNote>Gemini is not set up on this server. Add GEMINI_API_KEY to the backend settings and restart it.</ErrorNote>}
          <ErrorNote>{d?.finding.error || (actionError && errorText(actionError)) || (q.error && errorText(q.error))}</ErrorNote>
          {failed.map((p) => (
            <ErrorNote key={p.id}>
              <strong>{p.title}</strong> is back in {TABS.find((t) => t.statuses.includes(p.status))?.label}. {p.error}
            </ErrorNote>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex max-w-full flex-wrap rounded-lg bg-surface-100 p-0.5">
              {TABS.map((t) => (
                <button key={t.id} type="button" aria-pressed={t === current} onClick={() => setTab(t.id)} className={`px-3 py-1.5 text-xs font-medium rounded-md ${t === current ? 'bg-brand-600 text-white shadow-sm' : 'text-surface-500 hover:text-surface-800'}`}>
                  {t.label} {count(t) > 0 && `(${count(t)})`}
                </button>
              ))}
            </div>
            {canEdit && (
              <button type="button" className="btn-primary btn-sm" disabled={!d?.configured || d.finding.busy || findState.isLoading} onClick={() => { setTab('topics'); find(args); }}>
                {d?.finding.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />} Find 10 topics
              </button>
            )}
          </div>
          {d?.finding.busy && <Working>Looking through your search data for topics. This takes one to three minutes; you can leave this page.</Working>}
          {q.isFetching && !d && <Working>Loading…</Working>}
          {d && posts.length > 0 && (
            <ul className="card divide-y divide-surface-100">
              {posts.map((p) => (
                <PostRow
                  key={p.id}
                  post={p}
                  canEdit={canEdit}
                  pending={pending}
                  onOpen={() => go({ post: p.id })}
                  onEdit={() => go({ post: p.id, edit: '1' })}
                  onDelete={() => remove({ ...args, postId: p.id }, p)}
                  onApprove={async () => { if ((await outlines({ ...args, postId: p.id })).data) setTab('outlines'); }}
                  onReject={() => update({ ...args, postId: p.id, status: 'rejected' })}
                />
              ))}
            </ul>
          )}
          {d && !posts.length && !d.finding.busy && <EmptyState icon={PenLine} title={current.label} description={current.empty} />}
        </>
      )}
    </div>
  );
}
