// backend/src/modules/blog/blogText.js
// Checks on what the AI wrote for Blog Studio. Everything here is plain code, no AI.

import { pageKey } from '../notifications/pageWatch.js';

export const oneLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Same words = same topic ("What is a Softphone?" and "what is softphone"). */
export const topicKey = (v) =>
  String(v ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !['a', 'an', 'the', 'is', 'are', 'of', 'for', 'to', 'in', 'and'].includes(w))
    .sort()
    .join(' ');
export const slugify = (v) =>
  String(v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90)
    .replace(/-+$/, '');

/**
 * Search queries worth a blog: people see the website for them, but it ranks low.
 * rows: [{ query, clicks, impressions, posWeighted, source }]
 */
export function candidateQueries(rows, { isBranded = () => false, limit = 80 } = {}) {
  const byQuery = new Map();
  for (const r of rows) {
    const query = oneLine(r.query, 200).toLowerCase();
    // Addresses, search operators and single words don't make a topic
    if (!query || query.split(' ').length < 2 || query.length > 120 || /https?:|www\.|["<>]|\b(site|inurl|intitle):/.test(query)) continue;
    const q = byQuery.get(query) || { query, clicks: 0, impressions: 0, weighted: 0, source: r.source };
    // Never add Google and Bing together: Google's numbers win
    if (q.source !== r.source) continue;
    q.clicks += Number(r.clicks) || 0;
    q.impressions += Number(r.impressions) || 0;
    q.weighted += Number(r.posWeighted) || 0;
    byQuery.set(query, q);
  }
  return [...byQuery.values()]
    .map(({ weighted, ...q }) => ({ ...q, position: q.impressions ? Math.round((weighted / q.impressions) * 10) / 10 : 0 }))
    .filter((q) => q.impressions >= 5 && q.position >= 5 && !isBranded(q.query))
    // Close to page one is worth more than far away
    .sort((a, b) => b.impressions / Math.sqrt(b.position) - a.impressions / Math.sqrt(a.position))
    .slice(0, limit)
    .map((q, i) => ({ id: `Q${i + 1}`, ...q }));
}

/** Pages whose address shares most words with the query: maybe better to update than to write a new blog. */
export function similarPages(query, pages, limit = 2) {
  const stem = (w) => w.replace(/s$/, '');
  const wanted = [...new Set(topicKey(query).split(' ').map(stem))];
  return pages
    .map((p) => {
      const have = new Set(topicKey(p.path).split(' ').map(stem));
      const shared = wanted.filter((w) => have.has(w)).length;
      return { url: p.url, shared, share: shared / wanted.length };
    })
    .filter((p) => p.shared >= 2 && p.share >= 0.6)
    .sort((a, b) => b.share - a.share)
    .slice(0, limit)
    .map((p) => p.url);
}

/** Topics that point at real queries and aren't already on the list. Numbers come from the data, never from the AI. */
export function checkTopics(topics, candidates, knownKeys, { limit = 10, pages = [] } = {}) {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const seen = new Set(knownKeys);
  const out = [];
  for (const t of Array.isArray(topics) ? topics : []) {
    const title = oneLine(t?.title, 200);
    const main = byId.get(String(t?.mainQuery || '').trim());
    if (!title || !main || out.length >= limit) continue;
    const keys = [topicKey(title), topicKey(main.query)];
    if (keys.some((k) => seen.has(k))) continue;
    keys.forEach((k) => seen.add(k));
    const related = [...new Set([t.relatedQueries].flat().map(String))].map((id) => byId.get(id)).filter((q) => q && q !== main).slice(0, 5);
    out.push({
      title,
      keyword: main.query,
      reason: oneLine(t.reason, 400),
      evidence: [{ ...main, similar: similarPages(main.query, pages) }, ...related].map(({ id, ...q }) => q),
    });
  }
  return out;
}

const rows = (v) => (Array.isArray(v) ? v : []);
const lines = (v, max, limit) => [v].flat().map((x) => oneLine(x, max)).filter(Boolean).slice(0, limit);
/** Text inside a table cell or a marked box, where "|" separates the parts. */
const part = (v, max) => oneLine(v, max).replace(/\s*\|\s*/g, ' / ');

/** The word "Note:" is added when it is shown. */
const noteText = (v) => part(v, 500).replace(/^(?:note|tip|caution|important|warning)\s*:\s*/i, '').replace(/^\p{Ll}/u, (c) => c.toUpperCase());

/** What every outline must have. Returns the names of the missing parts. */
export function outlineGaps(o) {
  const count = (type) => o.sections.flatMap((s) => s.extras).filter((x) => x.type === type).length;
  return [
    o.sections.length < 7 && 'sections',
    o.sections.filter((s) => s.subheadings.length).length < 3 && 'subheadings',
    o.keyTakeaways.length < 3 && 'keyTakeaways',
    count('table') < 2 && 'tables',
    count('visual') < 1 && 'visuals',
    count('note') < 1 && 'notes',
    // One inside the blog and one at the end
    (count('cta') < 1 || !o.finalCta) && 'ctas',
    o.faqs.length < 5 && 'faqs',
  ].filter(Boolean);
}

/**
 * Complete outlines only; links and buttons only to pages we know exist.
 * Tables, visuals, notes and CTAs are placed in the section they belong to.
 */
export function checkOutlines(outlines, pages, home = '') {
  const byId = new Map(pages.map((p) => [p.id, p]));
  // Where a button goes when the AI named no valid page
  const contact = pages.find((p) => /\/(contact|book|get-in-touch|request-a?-?demo|demo)[^/]*\/?$/i.test(p.path || ''))?.url || home;
  return rows(outlines)
    .map((o) => {
      const sections = rows(o?.sections)
        .map((s) => ({
          heading: oneLine(s?.heading, 200),
          points: lines(s?.points, 300, 8),
          subheadings: lines(s?.subheadings, 200, 5),
          extras: [],
        }))
        .filter((s) => s.heading)
        .slice(0, 15);
      const place = (item, section) => sections[Math.min(Math.max(Math.round(Number(section)) || 1, 1), sections.length) - 1].extras.push(item);
      const cta = (c, i) => ({ id: `C${i + 1}`, type: 'cta', title: part(c.title, 120), detail: part(c.text, 300), button: part(c.button, 40).replace(/[[\]]/g, '') || 'Contact us', url: byId.get(String(c.page))?.url || contact });
      const ctas = rows(o?.ctas).filter((c) => part(c?.title, 120)).slice(0, 4);
      if (sections.length) {
        rows(o?.tables)
          .filter((t) => part(t?.title, 160) && lines(t?.columns, 80, 6).length >= 2)
          .slice(0, 4)
          .forEach((t, i) => place({ id: `T${i + 1}`, type: 'table', title: part(t.title, 160), columns: lines(t.columns, 80, 6).map((c) => part(c, 80)) }, t.section));
        rows(o?.notes).filter((n) => part(n?.text, 400)).slice(0, 3).forEach((n, i) => place({ id: `N${i + 1}`, type: 'note', detail: noteText(n.text) }, n.section));
        rows(o?.visuals)
          .filter((v) => part(v?.title, 160) && part(v?.shows, 600))
          .slice(0, 6)
          .forEach((v, i) => place({ id: `V${i + 1}`, type: 'visual', kind: part(v.kind, 60), title: part(v.title, 160), detail: part(v.shows, 600) }, v.section));
        // The last CTA closes the blog
        ctas.slice(0, -1).forEach((c, i) => place(cta(c, i), c.section));
      }
      return {
        name: oneLine(o?.name, 120),
        title: oneLine(o?.title, 200),
        angle: oneLine(o?.angle, 400),
        keyTakeaways: lines(o?.keyTakeaways, 300, 8),
        sections,
        finalCta: ctas.length ? cta(ctas.at(-1), ctas.length - 1) : null,
        faqs: lines(o?.faqs, 200, 10),
        links: [...new Set([o?.links].flat().map(String))].map((id) => byId.get(id)?.url).filter(Boolean).slice(0, 10),
      };
    })
    .filter((o) => o.title && !outlineGaps(o).length)
    .slice(0, 4);
}

/**
 * An outline as a person changed it. Boxes can be changed, moved or removed, but their type and
 * button address stay as approved. Returns null when no title or section is left.
 */
export function editOutline(old, input) {
  const boxes = new Map([...rows(old?.sections).flatMap((s) => rows(s.extras)), old?.finalCta].filter(Boolean).map((x) => [x.id, x]));
  const box = (x) => {
    const was = boxes.get(x?.id);
    if (!was) return null;
    boxes.delete(x.id); // each box only once
    const columns = lines(x.columns, 80, 6).map((c) => part(c, 80));
    const next = {
      ...was,
      ...(was.title !== undefined ? { title: part(x.title, 160) || was.title } : {}),
      ...(was.detail !== undefined ? { detail: (was.type === 'note' ? noteText(x.detail) : part(x.detail, 600)) || was.detail } : {}),
      ...(was.button !== undefined ? { button: part(x.button, 40).replace(/[[\]]/g, '') || was.button } : {}),
      ...(was.columns ? { columns: columns.length >= 2 ? columns : was.columns } : {}),
    };
    return next;
  };
  const sections = rows(input?.sections)
    .map((s) => ({ heading: oneLine(s?.heading, 200), points: lines(s?.points ?? [], 300, 8), subheadings: lines(s?.subheadings ?? [], 200, 5), extras: rows(s?.extras) }))
    .filter((s) => s.heading)
    .slice(0, 15)
    .map((s) => ({ ...s, extras: s.extras.map(box).filter(Boolean) }));
  const title = oneLine(input?.title, 200);
  if (!title || !sections.length) return null;
  return {
    ...old,
    title,
    angle: oneLine(input.angle, 400),
    keyTakeaways: lines(input.keyTakeaways ?? [], 300, 8),
    sections,
    finalCta: input.finalCta ? box(input.finalCta) : null,
    faqs: lines(input.faqs ?? [], 200, 10),
  };
}

const extrasOf = (outline) => rows(outline?.sections).flatMap((s) => rows(s.extras));
/** The rows the AI wrote for a planned table, or null when it is unusable. */
function tableRows(json, planned) {
  const found = rows(json?.tables).find((t) => String(t?.id) === planned.id);
  const width = planned.columns.length;
  const body = rows(found?.rows)
    .map((r) => rows(r).map((c) => part(c, 300)))
    .filter((r) => r.filter(Boolean).length >= 2)
    // The column names again, or a "---" line, are not data
    .filter((r) => !r.every((c, i) => !c || /^[-:\s]+$/.test(c) || c.toLowerCase() === planned.columns[i]?.toLowerCase()))
    .map((r) => Array.from({ length: width }, (_, i) => r[i] || '-'));
  return body.length >= 2 ? body : null;
}

/** Parts of the approved outline that the written blog lacks. */
export function articleGaps(json, outline) {
  const planned = rows(outline?.sections);
  const written = rows(json?.sections);
  return [
    written.length < planned.length && `all ${planned.length} sections`,
    ...planned.map((s, i) => rows(s.subheadings).length > 0 && !rows(written[i]?.blocks).some((b) => /^\s*###\s/.test(b)) && `"### " subheadings in the section "${s.heading}"`),
    ...extrasOf(outline).filter((x) => x.type === 'table' && !tableRows(json, x)).map((x) => `table ${x.id} with at least 3 rows`),
    rows(outline?.keyTakeaways).length > 0 && lines(json?.keyTakeaways, 400, 6).length < 3 && 'keyTakeaways',
    rows(outline?.faqs).length > 0 && rows(json?.faqs).filter((f) => oneLine(f?.question, 200) && oneLine(f?.answer, 3000)).length < 3 && 'faqs with answers',
  ].filter(Boolean);
}

const numbersIn = (text) => (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => String(Number(x.replace(/,/g, ''))));

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** "forty-four percent" → "44 percent", so figures written as words are checked too. */
const wordsToDigits = (text) =>
  String(text)
    .replace(new RegExp(`\\b(${TENS.join('|')})(?:[- ](${UNITS.slice(1, 10).join('|')}))?\\b`, 'gi'), (_, t, u) => String((TENS.indexOf(t.toLowerCase()) + 2) * 10 + (u ? UNITS.indexOf(u.toLowerCase()) : 0)))
    .replace(new RegExp(`\\b(${UNITS.join('|')})(?=\\s+(?:percent|per cent|times|weeks?|months?|years?|(?:to|or)\\s+\\S+\\s+(?:percent|times|weeks|months|years)))`, 'gi'), (u) => String(UNITS.indexOf(u.toLowerCase())));
/** "6 to 8 months" → "8 month". A lone 8 elsewhere on the website does not prove it. */
const durationsIn = (digits) => [...digits.matchAll(/(\d+)[\s-]+(week|month|year)s?\b/gi)].map((m) => `${Number(m[1])} ${m[2].toLowerCase()}`);
// "According to data from …": a person must confirm the source says so
const OUTSIDE_SOURCE = /\baccording to\b|\b(?:data|research|stud(?:y|ies)|surveys?|reports?|statistics) (?:from|by|shows?|finds?|found|suggests?|indicates?|tracked)\b/i;

const BULLET = /^\s*[-*•]\s/;
/** "CTA C1: ..." typed as a paragraph; the real box is added from the outline. */
const PLANNED_BOX = /^[^\p{L}\p{N}]*(?:(?:table|note|visual|cta)\s+)?[TNVC]\d\s*[\])*]*\s*[:.–—-]/iu;
/** A section's own text: no boxes, no list of one item (it only repeats the paragraph above), no second copy of a planned table. */
function ownBlocks(blocks, planned) {
  const hasTable = rows(planned?.extras).some((x) => x.type === 'table');
  const all = [blocks].flat().map((b) => String(b ?? '').trim()).filter((b) => b && !(hasTable && b.startsWith('|')) && !PLANNED_BOX.test(b));
  return all.filter((b, i) => !BULLET.test(b) || b.includes('\n') || BULLET.test(all[i - 1] || '') || BULLET.test(all[i + 1] || ''));
}

/** Words per main section. The published blogs this was measured on have about 350. */
export const SECTION_WORDS = { min: 300, max: 450 };

/** Signs of a lazy answer. Worth asking once more, but not worth losing the draft. */
export function articleWeaknesses(json, outline) {
  const plain = (v) => topicKey(String(v ?? '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''));
  const points = new Set(rows(outline?.sections).flatMap((s) => rows(s.points)).map(plain));
  const copied = rows(json?.sections).flatMap((s) => rows(s?.blocks)).filter((b) => points.has(plain(b))).length;
  const planned = rows(outline?.sections).length;
  const words = rows(json?.sections).reduce((n, s, i) => n + wordCount(ownBlocks(s?.blocks, rows(outline?.sections)[i]).join('\n')), 0);
  return [
    copied > 3 && 'its own text: outline points were copied instead of explained in full paragraphs',
    words < planned * SECTION_WORDS.min * 0.85 && `enough depth: these ${planned} sections had only ${words} words together, and each one needs ${SECTION_WORDS.min}-${SECTION_WORDS.max}`,
  ].filter(Boolean);
}

/**
 * The article as Markdown. The layout is made here, because weaker models forget line breaks,
 * and every planned table, visual, note and CTA is put in its place from the approved outline.
 * Marked boxes: > [!NOTE] text   > [!CTA] title | text | [button](url)   > [!VISUAL] title | what to show
 */
export function buildArticle(json, outline = {}) {
  const written = (list, id) => part(rows(list).find((x) => String(x?.id) === id)?.text, 500);
  /** CTA text without its headline in front, which is shown above it already. */
  const ctaText = (x) => {
    const text = written(json?.ctas, x.id) || x.detail;
    const rest = text.toLowerCase().startsWith(x.title.toLowerCase()) ? text.slice(x.title.length).replace(/^[\s.:!?,–—-]+/, '') : text;
    return rest || x.detail;
  };
  const extra = (x) => {
    if (x.type === 'table') {
      const body = tableRows(json, x);
      if (!body) return '';
      const tr = (cells) => `| ${cells.join(' | ')} |`;
      return `**${x.title}**\n\n${[tr(x.columns), tr(x.columns.map(() => '---')), ...body.map(tr)].join('\n')}`;
    }
    if (x.type === 'note') return `> [!NOTE] ${noteText(written(json?.notes, x.id)) || x.detail}`;
    if (x.type === 'visual') return `> [!VISUAL] ${x.title} | ${[x.kind, x.detail].filter(Boolean).join(': ')}`;
    return `> [!CTA] ${[x.title, ctaText(x), x.url ? `[${x.button}](${x.url})` : x.button].filter(Boolean).join(' | ')}`;
  };
  const order = ['table', 'note', 'visual', 'cta'];
  const extras = rows(outline?.sections).map((s) => [...rows(s.extras)].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type)).map(extra).filter(Boolean));
  const blocks = (v) => {
    const lines = [v].flat().map((b) => String(b ?? '').trim()).filter(Boolean);
    // List items and table rows stay together; everything else is its own paragraph
    const kind = (l) => (/^[-*•]\s/.test(l) ? 'ul' : /^\d+[.)]\s/.test(l) ? 'ol' : l.startsWith('|') ? 'table' : 'text');
    return lines.map((l, i) => (i ? (kind(l) !== 'text' && kind(l) === kind(lines[i - 1]) ? '\n' : '\n\n') : '') + l).join('');
  };
  const heading = (v) => oneLine(v, 200).replace(/^#+\s*/, '');
  const sections = rows(json?.sections)
    .map((s, i) => ({ heading: s?.heading, blocks: ownBlocks(s?.blocks, rows(outline?.sections)[i]) }))
    .filter((s) => heading(s.heading) && blocks(s.blocks));
  // If the AI merged sections, what belonged to the missing ones goes to the last one
  const boxes = (i) => (i === sections.length - 1 ? extras.slice(i).flat() : extras[i] || []);
  const takeaways = lines(json?.keyTakeaways, 400, 8).map((t) => `- ${t.replace(/^[-*•]\s+/, '')}`);
  const faqs = rows(json?.faqs).filter((f) => heading(f?.question) && oneLine(f?.answer, 3000));
  return [
    blocks(json?.introduction),
    ...(takeaways.length ? [`## Key takeaways\n\n${takeaways.join('\n')}`] : []),
    ...sections.map((s, i) => [`## ${heading(s.heading)}`, blocks(s.blocks), ...boxes(i)].join('\n\n')),
    ...(faqs.length ? [`## Frequently asked questions\n\n${faqs.map((f) => `### ${heading(f.question)}\n\n${oneLine(f.answer, 3000)}`).join('\n\n')}`] : []),
    ...(blocks(json?.closing) ? [`## ${heading(json.closingHeading) || 'Next step'}\n\n${blocks(json.closing)}`] : []),
    ...(outline?.finalCta ? [extra(outline.finalCta)] : []),
  ]
    .filter(Boolean)
    .join('\n\n')
    // T1 is our own label; readers just see a table under the text
    .replace(/[ \t]*(?:\[(?:(?:table|note|visual|cta)\s+)?[TNVC]\d\]|\((?:(?:table|note|visual|cta)\s+)?[TNVC]\d\))/gi, '')
    .replace(/\b(?:the )?table T\d\b/gi, (m) => (/^[A-Z]/.test(m) && !/^Table/.test(m) ? 'The table below' : 'the table below'))
    .replace(/(^|[.!?]\s+)the table below/gm, '$1The table below');
}

/** Remove links and images the AI added that don't lead to a known page of this website. */
export function cleanLinks(markdown, allowedUrls, host) {
  const allowed = new Set(allowedUrls.map((u) => pageKey(u, host)?.key).filter(Boolean));
  let removed = 0;
  const article = String(markdown || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\(\s*([^)\s]+)[^)]*\)/g, (whole, text, url) => {
      const page = pageKey(url, host);
      if (page && allowed.has(page.key)) return `[${text}](${page.url})`;
      removed += 1;
      return text;
    })
    // Raw HTML has no place in the article
    .replace(/<\/?[a-z][^>\n]*>/gi, '')
    .trim();
  return { article, removed };
}

/**
 * Sentences a person must verify: they quote an outside source, or contain a figure,
 * year, price or percentage that is not in the material the writer was given.
 */
export function sentencesToCheck(article, material, limit = 40) {
  const given = wordsToDigits(material);
  const known = new Set(numbersIn(given));
  const knownDurations = new Set(durationsIn(given));
  const out = [];
  for (const line of String(article || '').split('\n')) {
    if (line.startsWith('> [!VISUAL]')) continue; // an instruction for the designer, not text for readers
    const text = line.replace(/^> \[!\w+\]\s*/, '').replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s*)/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`|]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const sentence of text.split(/(?<=[.!?])\s+(?=\S)/)) {
      const digits = wordsToDigits(sentence);
      const unknown = numbersIn(digits).filter((x) => !known.has(x));
      // Small counts such as "3 steps" are fine; prices, percentages and bigger numbers are claims
      if (OUTSIDE_SOURCE.test(sentence) || durationsIn(digits).some((d) => !knownDurations.has(d)) || unknown.some((x) => Number(x) > 12 || /[%$€£₹]|\bpercent\b|\btimes\b|\d\s*x\b/i.test(digits))) out.push(sentence.slice(0, 300));
    }
  }
  return [...new Set(out)].slice(0, limit);
}

export const wordCount = (markdown) => String(markdown || '').replace(/\]\([^)]*\)/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// USD per 1M tokens, https://ai.google.dev/gemini-api/docs/pricing (checked December 2026)
export function costUsd(model, inputTokens, outputTokens, now = new Date()) {
  const from2027 = now >= new Date('2027-01-01T00:00:00Z');
  const price = {
    'gemini-3.8-flash': from2027 ? [1.5, 7.5] : [0.75, 3.75],
    'gemini-3.6-flash': from2027 ? [1.5, 7.5] : [0.75, 3.75],
    'gemini-3.5-flash-lite': [0.3, 2.5],
  }[String(model || '').replace(/^models\//, '')];
  return price ? (inputTokens * price[0] + outputTokens * price[1]) / 1e6 : 0;
}
