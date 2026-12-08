// frontend/src/components/common/TableSorter.jsx
// Click-to-sort for every table in the app, mounted once in App.jsx.
//
// Click a column header to sort the rows on screen by it (numbers largest first,
// text A-Z); click again to reverse. Values are read from the cell text, so
// "1,234", "12.5%", "3.4K", "2m 30s" and dates sort as numbers. A cell can give
// an exact value with data-sort-value.
//
// Left alone: tables with data-nosort, tables whose headers already have their
// own sort buttons, and header cells spanning several columns. Rows starting with
// "Total" stay at the bottom, and a detail row that belongs to the row above
// (fewer cells, e.g. one colSpan cell) moves with it. When React re-renders the
// rows, the chosen sort is applied again.

import { useEffect } from 'react';

const INTERACTIVE = 'button, a, input, select, textarea, label, [role="button"]';

/** A table can be sorted here unless it opts out or already sorts itself. */
function sortableTable(table) {
  if (!table || table.hasAttribute('data-nosort') || !table.tHead) return false;
  return !table.tHead.querySelector('th button, th [role="button"]');
}

/** Column index of a cell, counting colSpans of the cells before it. */
function columnIndex(cell) {
  let i = 0;
  for (const c of cell.parentElement.cells) {
    if (c === cell) return i;
    i += c.colSpan || 1;
  }
  return -1;
}

/** The cell of a row that sits in column `col`. */
function cellAt(row, col) {
  let i = 0;
  for (const c of row.cells) {
    const span = c.colSpan || 1;
    if (col >= i && col < i + span) return c;
    i += span;
  }
  return null;
}

const UNITS = { k: 1e3, m: 1e6, b: 1e9 };

/** Number, date or text from a cell, so columns sort the way they read. */
function cellValue(cell) {
  if (!cell) return null;
  const given = cell.getAttribute('data-sort-value');
  const text = (given ?? cell.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!text || /^[-–—]$|^n\/?a$/i.test(text)) return null;

  // Dates ("Dec 3, 2026", "December 2026", "2026-12-03", "03/12/2026 10:00")
  if (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d|^\d{4}-\d{2}(-\d{2})?\b|^\d{1,2}\/\d{1,2}\/\d{2,4}\b|^\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text)) {
    const t = Date.parse(text.replace(/^(\d{1,2})\s+([a-z]{3,})/i, '$2 $1'));
    if (!Number.isNaN(t)) return t;
  }

  // Durations like "2m 30s", "1h 5m", "45s" (lower-case units; "2M" is 2 million)
  const dur = text.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in)?)?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ec)?)?$/);
  if (dur && (dur[1] || dur[2] || dur[3])) return (+dur[1] || 0) * 3600 + (+dur[2] || 0) * 60 + (+dur[3] || 0);

  // Numbers with separators, currency, %, K/M/B and a trailing change like "1,234 (+5%)"
  const num = text.match(/^[^\d+\-.]{0,3}([+\-−]?\d[\d,]*(?:\.\d+)?|[+\-−]?\.\d+)\s*([kmb])?(?![a-z])/i);
  if (num) {
    const n = parseFloat(num[1].replace(/,/g, '').replace('−', '-'));
    if (!Number.isNaN(n)) return n * (UNITS[(num[2] || '').toLowerCase()] || 1);
  }
  return text.toLowerCase();
}

function headerCells(table) {
  return [...table.tHead.rows].flatMap((r) => [...r.cells]);
}

/** Put the body rows in the order of the table's chosen column. */
function applySort(table) {
  const col = Number(table.dataset.sortCol);
  const dir = table.dataset.sortDir === 'asc' ? 1 : -1;
  if (Number.isNaN(col)) return;
  const headCols = headerCells(table).reduce((n, c) => Math.max(n, columnIndex(c) + (c.colSpan || 1)), 0);

  for (const body of table.tBodies) {
    const rows = [...body.rows];
    // Rows with a full set of cells start a group; shorter rows (details, notes) follow theirs
    const groups = [];
    const lead = [];
    for (const row of rows) {
      const width = [...row.cells].reduce((n, c) => n + (c.colSpan || 1), 0);
      const full = row.cells.length > 1 && width >= Math.min(headCols, 2);
      if (full) groups.push({ rows: [row], value: cellValue(cellAt(row, col)), total: /^(grand )?total\b/i.test(row.cells[0]?.textContent.trim() || '') });
      else if (groups.length) groups[groups.length - 1].rows.push(row);
      else lead.push(row);
    }
    if (groups.length < 2) continue;

    const order = groups
      .map((g, i) => ({ ...g, i }))
      .sort((a, b) => {
        if (a.total !== b.total) return a.total ? 1 : -1;
        const av = a.value;
        const bv = b.value;
        if (av === null || bv === null) return av === bv ? a.i - b.i : av === null ? 1 : -1; // empty cells last
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir || a.i - b.i;
        return String(av).localeCompare(String(bv), undefined, { numeric: true }) * dir || a.i - b.i;
      });
    const wanted = [...lead, ...order.flatMap((g) => g.rows)];
    if (wanted.every((r, i) => r === rows[i])) continue; // already in order
    const frag = document.createDocumentFragment();
    wanted.forEach((r) => frag.appendChild(r));
    body.appendChild(frag);
  }
}

/** Show the arrow on the active header only. */
function markHeader(table, th) {
  for (const c of headerCells(table)) if (c !== th) c.removeAttribute('data-sort-dir');
  th.setAttribute('data-sort-dir', table.dataset.sortDir);
}

export default function TableSorter() {
  useEffect(() => {
    const onClick = (e) => {
      const th = e.target.closest?.('thead th');
      if (!th || e.target.closest(INTERACTIVE)) return;
      const table = th.closest('table');
      if (!sortableTable(table) || (th.colSpan || 1) > 1 || th.hasAttribute('data-nosort')) return;
      const col = columnIndex(th);
      if (col < 0) return;

      if (Number(table.dataset.sortCol) === col) {
        table.dataset.sortDir = table.dataset.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        // First click: numbers largest first, text A-Z
        const sample = [...table.tBodies].flatMap((b) => [...b.rows]).map((r) => cellValue(cellAt(r, col))).find((v) => v !== null);
        table.dataset.sortCol = String(col);
        table.dataset.sortDir = typeof sample === 'number' ? 'desc' : 'asc';
      }
      markHeader(table, th);
      applySort(table);
    };

    // React re-renders rows when data changes; sort them again (batched)
    const pending = new Set();
    let frame = 0;
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const node = m.target.nodeType === 1 ? m.target : m.target.parentElement;
        const table = node?.closest?.('table[data-sort-col]');
        if (table) pending.add(table);
      }
      if (pending.size && !frame) {
        frame = setTimeout(() => {
          frame = 0;
          const tables = [...pending];
          pending.clear();
          tables.forEach((t) => t.isConnected && applySort(t));
        }, 0);
      }
    });

    document.addEventListener('click', onClick);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      document.removeEventListener('click', onClick);
      observer.disconnect();
      clearTimeout(frame);
    };
  }, []);
  return null;
}
