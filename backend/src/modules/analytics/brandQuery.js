// backend/src/modules/analytics/brandQuery.js
// Decide whether a search query is "branded" (someone searching for the
// business by name) or "non-branded".
//
// Brand words come from the website's saved list, or by default from its
// domain and name ("missivedigital.com" + "Missive Digital Marketing LLP" →
// "missivedigital", "missive"). A query is branded when:
//   - it contains a brand word, ignoring spaces ("missive digital"), or
//   - one of its words is a close misspelling of a brand word
//     ("massive" ≈ "missive", "tragophone" ≈ "tragofone"), or
//   - one of its words is the start of a brand word (5+ letters: "trago" → "tragofone").

const GENERIC = new Set([
  'the', 'and', 'of', 'for', 'a', 'an', 'llp', 'llc', 'ltd', 'limited', 'pvt', 'private', 'inc', 'co', 'corp',
  'company', 'group', 'solutions', 'services', 'technologies', 'technology', 'tech', 'digital', 'marketing',
  'agency', 'media', 'labs', 'studio', 'global', 'india', 'online', 'software', 'systems', 'consulting', 'www',
]);
const TLD_PARTS = new Set(['com', 'net', 'org', 'io', 'co', 'in', 'ai', 'app', 'dev', 'uk', 'us', 'biz', 'info']);

const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Default brand words for a website, from its domain and name. */
export function defaultBrandTerms(website) {
  const out = new Set();
  const host = String(website?.domain || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const label = host.split('.').find((p) => p && !TLD_PARTS.has(p));
  if (label && label.length >= 3) out.add(label.replace(/[^a-z0-9]/g, ''));
  const nameWords = words(website?.name).filter((w) => !GENERIC.has(w) && w.length >= 3);
  if (nameWords.length) {
    out.add(nameWords.join(' '));
    if (nameWords[0].length >= 4) out.add(nameWords[0]);
  }
  return [...out].filter(Boolean);
}

/** Saved brand words, or the defaults when none are saved. */
export function brandTermsFor(website) {
  try {
    const saved = website?.brandKeywords ? JSON.parse(website.brandKeywords) : null;
    if (Array.isArray(saved) && saved.length) return { terms: saved, custom: true };
  } catch {
    /* fall back to defaults */
  }
  return { terms: defaultBrandTerms(website), custom: false };
}

function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Build a matcher. Returns (query) => null | { term, how: 'name' | 'spelling' | 'start' }.
 * Results are memoised, since the same query appears on many days.
 */
export function brandMatcher(terms) {
  const list = terms.map((t) => ({ raw: t, compact: compact(t), single: words(t).length === 1 ? compact(t) : null })).filter((t) => t.compact.length >= 2);
  const memo = new Map();
  return (query) => {
    if (memo.has(query)) return memo.get(query);
    let hit = null;
    const q = compact(query);
    const qWords = words(query);
    for (const t of list) {
      if (q.includes(t.compact)) {
        hit = { term: t.raw, how: 'name' };
        break;
      }
    }
    if (!hit) {
      outer: for (const t of list) {
        if (!t.single || t.single.length < 5) continue;
        const max = t.single.length >= 8 ? 2 : 1;
        for (const w of qWords) {
          if (w.length >= 4 && editDistance(w, t.single, max) <= max) {
            hit = { term: t.raw, how: 'spelling' };
            break outer;
          }
          if (w.length >= 5 && t.single.startsWith(w)) {
            hit = { term: t.raw, how: 'start' };
            break outer;
          }
        }
      }
    }
    memo.set(query, hit);
    return hit;
  };
}
