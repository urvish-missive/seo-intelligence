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

/** Outlines with real headings; links only to pages we know exist. */
export function checkOutlines(outlines, pages) {
  const byId = new Map(pages.map((p) => [p.id, p]));
  return (Array.isArray(outlines) ? outlines : [])
    .map((o) => ({
      name: oneLine(o?.name, 120),
      title: oneLine(o?.title, 200),
      angle: oneLine(o?.angle, 400),
      sections: (Array.isArray(o?.sections) ? o.sections : [])
        .map((s) => ({ heading: oneLine(s?.heading, 200), points: [s?.points].flat().map((p) => oneLine(p, 300)).filter(Boolean).slice(0, 8) }))
        .filter((s) => s.heading)
        .slice(0, 15),
      faqs: [o?.faqs].flat().map((f) => oneLine(f, 200)).filter(Boolean).slice(0, 8),
      links: [...new Set([o?.links].flat().map(String))].map((id) => byId.get(id)?.url).filter(Boolean).slice(0, 6),
    }))
    .filter((o) => o.title && o.sections.length >= 3)
    .slice(0, 4);
}

const numbersIn = (text) => (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => String(Number(x.replace(/,/g, ''))));

const UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
/** "forty-four percent" → "44 percent", so figures written as words are checked too. */
const wordsToDigits = (text) =>
  String(text)
    .replace(new RegExp(`\\b(${TENS.join('|')})(?:[- ](${UNITS.slice(1, 10).join('|')}))?\\b`, 'gi'), (_, t, u) => String((TENS.indexOf(t.toLowerCase()) + 2) * 10 + (u ? UNITS.indexOf(u.toLowerCase()) : 0)))
    .replace(new RegExp(`\\b(${UNITS.join('|')})(?=\\s+(?:percent|per cent|times))`, 'gi'), (u) => String(UNITS.indexOf(u.toLowerCase())));
// "According to data from …": a person must confirm the source says so
const OUTSIDE_SOURCE = /\baccording to\b|\b(?:data|research|stud(?:y|ies)|surveys?|reports?|statistics) (?:from|by|shows?|finds?|found|suggests?|indicates?|tracked)\b/i;

/** The article as Markdown. The layout is made here, because weaker models forget line breaks. */
export function buildArticle(json) {
  const blocks = (v) => {
    const lines = [v].flat().map((b) => String(b ?? '').trim()).filter(Boolean);
    // List items and table rows stay together; everything else is its own paragraph
    const kind = (l) => (/^[-*•]\s/.test(l) ? 'ul' : /^\d+[.)]\s/.test(l) ? 'ol' : l.startsWith('|') ? 'table' : 'text');
    return lines.map((l, i) => (i ? (kind(l) !== 'text' && kind(l) === kind(lines[i - 1]) ? '\n' : '\n\n') : '') + l).join('');
  };
  const heading = (v) => oneLine(v, 200).replace(/^#+\s*/, '');
  const sections = (Array.isArray(json?.sections) ? json.sections : []).filter((s) => heading(s?.heading) && blocks(s?.blocks));
  const faqs = (Array.isArray(json?.faqs) ? json.faqs : []).filter((f) => heading(f?.question) && oneLine(f?.answer, 3000));
  return [
    blocks(json?.introduction),
    ...sections.map((s) => `## ${heading(s.heading)}\n\n${blocks(s.blocks)}`),
    ...(faqs.length ? [`## Frequently asked questions\n\n${faqs.map((f) => `### ${heading(f.question)}\n\n${oneLine(f.answer, 3000)}`).join('\n\n')}`] : []),
    ...(blocks(json?.closing) ? [`## ${heading(json.closingHeading) || 'Next step'}\n\n${blocks(json.closing)}`] : []),
  ].filter(Boolean).join('\n\n');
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
export function sentencesToCheck(article, material, limit = 20) {
  const known = new Set(numbersIn(wordsToDigits(material)));
  const out = [];
  for (const line of String(article || '').split('\n')) {
    const text = line.replace(/^\s*(?:#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s*)/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`|]/g, ' ').replace(/\s+/g, ' ').trim();
    for (const sentence of text.split(/(?<=[.!?])\s+(?=\S)/)) {
      const unknown = numbersIn(wordsToDigits(sentence)).filter((x) => !known.has(x));
      // Small counts such as "3 steps" are fine; prices, percentages and bigger numbers are claims
      if (OUTSIDE_SOURCE.test(sentence) || unknown.some((x) => Number(x) > 12 || /[%$€£₹]|\bpercent\b|\btimes\b|\d\s*x\b/i.test(sentence))) out.push(sentence.slice(0, 300));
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
