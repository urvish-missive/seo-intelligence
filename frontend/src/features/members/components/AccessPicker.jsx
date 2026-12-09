// frontend/src/features/members/components/AccessPicker.jsx
// Pick which clients a member is assigned to and which app pages they can open.
// value: { clientIds: string[], allowedPages: string[] | null }  (null pages = all pages)

import React, { useMemo, useState } from 'react';
import { APP_PAGES } from '../../auth/pageAccess.js';
import { Building2, LayoutGrid, Search, Info } from 'lucide-react';

export default function AccessPicker({ clients, value, onChange, seesAllClients = false, disabled = false }) {
  const [query, setQuery] = useState('');
  const selected = useMemo(() => new Set(value.clientIds), [value.clientIds]);
  const allPages = value.allowedPages === null;
  const pages = new Set(allPages ? APP_PAGES.map((p) => p.key) : value.allowedPages);

  const shown = clients.filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()));

  const toggleClient = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    onChange({ ...value, clientIds: [...next] });
  };
  const setAllClients = (on) => onChange({ ...value, clientIds: on ? clients.map((c) => c.id) : [] });

  const togglePage = (key) => {
    const next = new Set(pages);
    next.has(key) ? next.delete(key) : next.add(key);
    onChange({ ...value, allowedPages: next.size === APP_PAGES.length ? null : APP_PAGES.map((p) => p.key).filter((k) => next.has(k)) });
  };

  return (
    <div className="grid md:grid-cols-2 gap-4">
      {/* Clients */}
      <div className="border border-surface-200 rounded-lg">
        <div className="px-3 py-2 border-b border-surface-100 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-surface-800 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-brand-600" /> Clients ({selected.size}/{clients.length})
          </span>
          {!disabled && clients.length > 0 && (
            <div className="flex gap-2 text-2xs">
              <button type="button" className="text-brand-600 hover:underline" onClick={() => setAllClients(true)}>All</button>
              <button type="button" className="text-surface-500 hover:underline" onClick={() => setAllClients(false)}>None</button>
            </div>
          )}
        </div>
        {seesAllClients && (
          <p className="mx-3 mt-2 p-2 rounded bg-sky-50 text-sky-800 text-2xs flex gap-1.5">
            <Info className="w-3.5 h-3.5 flex-shrink-0" />
            This role sees every client, so assignments only matter if you change them to a non-admin role.
          </p>
        )}
        {clients.length > 6 && (
          <div className="relative mx-3 mt-2">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-surface-400" />
            <input className="input py-1 pl-8 text-xs" placeholder="Find a client…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
        <div className="max-h-64 overflow-y-auto p-2 space-y-0.5">
          {clients.length === 0 && <p className="text-xs text-surface-400 p-2">No clients in this workspace yet.</p>}
          {shown.map((c) => (
            <label key={c.id} className={`flex items-center gap-2 px-2 py-1.5 rounded text-sm ${disabled ? '' : 'hover:bg-surface-50 cursor-pointer'}`}>
              <input type="checkbox" checked={selected.has(c.id)} disabled={disabled} onChange={() => toggleClient(c.id)} />
              <span className="flex-1 text-surface-800">{c.name}</span>
              {c.websites !== undefined && (
                <span className="text-2xs text-surface-400">{c.websites} site{c.websites === 1 ? '' : 's'}</span>
              )}
            </label>
          ))}
        </div>
      </div>

      {/* Pages */}
      <div className="border border-surface-200 rounded-lg">
        <div className="px-3 py-2 border-b border-surface-100 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-surface-800 flex items-center gap-1.5">
            <LayoutGrid className="w-3.5 h-3.5 text-brand-600" /> Pages ({allPages ? 'all' : pages.size})
          </span>
          {!disabled && (
            <div className="flex gap-2 text-2xs">
              <button type="button" className="text-brand-600 hover:underline" onClick={() => onChange({ ...value, allowedPages: null })}>All</button>
              <button type="button" className="text-surface-500 hover:underline" onClick={() => onChange({ ...value, allowedPages: [] })}>None</button>
            </div>
          )}
        </div>
        <div className="p-2 space-y-0.5">
          {APP_PAGES.map((p) => (
            <label key={p.key} className={`flex items-center gap-2 px-2 py-1.5 rounded text-sm ${disabled ? '' : 'hover:bg-surface-50 cursor-pointer'}`}>
              <input type="checkbox" checked={pages.has(p.key)} disabled={disabled} onChange={() => togglePage(p.key)} />
              <span className="text-surface-800">{p.label}</span>
            </label>
          ))}
        </div>
        <p className="px-3 pb-3 text-2xs text-surface-400">
          Pages also depend on the role: a page is only usable if the role has permission for it.
        </p>
      </div>
    </div>
  );
}
