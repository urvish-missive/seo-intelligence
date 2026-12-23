// frontend/src/features/blog/OutlineEditor.jsx
// Change a planned blog before it is written: texts, order of sections, and the planned boxes.

import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from 'lucide-react';

const TYPES = { table: 'Table', visual: 'Visual graphic', note: 'Note', cta: 'CTA' };
const toText = (list) => (list || []).join('\n');
const toList = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);

function Field({ label, hint, rows, value, onChange }) {
  return (
    <label className="block text-xs font-medium text-surface-700">
      {label} {hint && <span className="font-normal text-surface-500">({hint})</span>}
      {rows ? (
        <textarea className="input mt-1 text-sm font-normal" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input className="input mt-1 text-sm font-normal" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </label>
  );
}

function IconButton({ label, icon: Icon, danger, ...props }) {
  return (
    <button type="button" className={`btn-ghost btn-sm ${danger ? 'text-rose-700' : ''}`} aria-label={label} title={label} {...props}>
      <Icon className="w-4 h-4" />
    </button>
  );
}

function Box({ item, onChange, onRemove }) {
  const set = (key) => (value) => onChange({ ...item, [key]: value });
  return (
    <div className="p-3 rounded-md bg-surface-50 border border-surface-200 space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-surface-900">{TYPES[item.type]}</span>
        <IconButton label={`Remove this ${TYPES[item.type]}`} icon={Trash2} danger onClick={onRemove} />
      </div>
      {item.title !== undefined && <Field label="Title" value={item.title} onChange={set('title')} />}
      {item.columns !== undefined && <Field label="Columns" hint="one per line, at least 2" rows={3} value={item.columns} onChange={set('columns')} />}
      {item.detail !== undefined && <Field label={item.type === 'visual' ? 'What to draw' : 'Text'} rows={2} value={item.detail} onChange={set('detail')} />}
      {item.button !== undefined && <Field label="Button" value={item.button} onChange={set('button')} />}
    </div>
  );
}

const openBox = (x) => (x?.columns ? { ...x, columns: toText(x.columns) } : x);
const closeBox = (x) => (x?.columns !== undefined ? { ...x, columns: toList(x.columns) } : x);
let nextKey = 0;
const openSection = (s) => ({ key: (nextKey += 1), heading: s.heading, points: toText(s.points), subheadings: toText(s.subheadings), extras: (s.extras || []).map(openBox) });

export default function OutlineEditor({ outline, saving, onSave, onCancel, onDirty }) {
  const [form, setForm] = useState(() => ({
    title: outline.title,
    angle: outline.angle || '',
    keyTakeaways: toText(outline.keyTakeaways),
    sections: outline.sections.map(openSection),
    faqs: toText(outline.faqs),
    finalCta: outline.finalCta || null,
  }));
  const [first] = useState(form);
  const changed = form !== first;
  useEffect(() => {
    onDirty(changed);
    return () => onDirty(false);
  }, [changed]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const setSections = (fn) => setForm((f) => ({ ...f, sections: fn(f.sections) }));
  const setSection = (i, change) => setSections((all) => all.map((s, k) => (k === i ? { ...s, ...change } : s)));
  const move = (i, by) =>
    setSections((all) => {
      const next = [...all];
      [next[i], next[i + by]] = [next[i + by], next[i]];
      return next;
    });
  const valid = form.title.trim() && form.sections.some((s) => s.heading.trim());
  const save = () =>
    onSave({
      ...form,
      keyTakeaways: toList(form.keyTakeaways),
      faqs: toList(form.faqs),
      sections: form.sections.map(({ key, ...s }) => ({ ...s, points: toList(s.points), subheadings: toList(s.subheadings), extras: s.extras.map(closeBox) })),
    });

  return (
    <div className="space-y-4">
      <Field label="Blog title" value={form.title} onChange={set('title')} />
      <Field label="Angle" rows={2} value={form.angle} onChange={set('angle')} />
      <Field label="Key takeaways" hint="one per line" rows={5} value={form.keyTakeaways} onChange={set('keyTakeaways')} />
      {form.sections.map((s, i) => (
        <fieldset key={s.key} className="border border-surface-200 rounded-lg p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-surface-900">Section {i + 1}</span>
            <span className="flex">
              <IconButton label={`Move section ${i + 1} up`} icon={ArrowUp} disabled={i === 0} onClick={() => move(i, -1)} />
              <IconButton label={`Move section ${i + 1} down`} icon={ArrowDown} disabled={i === form.sections.length - 1} onClick={() => move(i, 1)} />
              <IconButton label={`Remove section ${i + 1}`} icon={Trash2} danger disabled={form.sections.length === 1} onClick={() => setSections((all) => all.filter((_, k) => k !== i))} />
            </span>
          </div>
          <Field label="Heading" value={s.heading} onChange={(heading) => setSection(i, { heading })} />
          <Field label="Points to cover" hint="one per line" rows={4} value={s.points} onChange={(points) => setSection(i, { points })} />
          <Field label="Subheadings" hint="one per line" rows={2} value={s.subheadings} onChange={(subheadings) => setSection(i, { subheadings })} />
          {s.extras.map((x, k) => (
            <Box
              key={x.id}
              item={x}
              onChange={(next) => setSection(i, { extras: s.extras.map((y, n) => (n === k ? next : y)) })}
              onRemove={() => setSection(i, { extras: s.extras.filter((_, n) => n !== k) })}
            />
          ))}
        </fieldset>
      ))}
      {form.sections.length < 15 && (
        <button type="button" className="btn-secondary btn-sm" onClick={() => setSections((all) => [...all, openSection({ heading: '' })])}>
          <Plus className="w-4 h-4" /> Add section
        </button>
      )}
      <Field label="FAQs" hint="one per line" rows={6} value={form.faqs} onChange={set('faqs')} />
      {form.finalCta && (
        <div className="space-y-1">
          <span className="text-xs font-semibold text-surface-900">At the end</span>
          <Box item={form.finalCta} onChange={set('finalCta')} onRemove={() => set('finalCta')(null)} />
        </div>
      )}
      <div className="flex flex-wrap gap-2 sticky bottom-0 bg-white py-3 border-t border-surface-100">
        <button type="button" className="btn-primary btn-sm" disabled={saving || !changed || !valid} onClick={save}>
          {saving && <Loader2 className="w-4 h-4 animate-spin" />} Save outline
        </button>
        <button type="button" className="btn-secondary btn-sm" disabled={saving} onClick={() => onCancel(changed)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
