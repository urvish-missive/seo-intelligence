// backend/src/modules/aiSearch/aiSearchData.js
// AI Search page: periods, comparisons and the facts for the summary. No database here.

import { compareCount, n, shortPage } from '../notifications/emailSummary.js';

const DELAY_DAYS = 3; // Search Console's last days are not final yet
const SMALL = 20; // below this in both periods, a change says nothing
const NOTABLE = 0.1;
export const AI_DATA_FROM = '2026-05-18'; // Google's AI report has no earlier days

export const METRICS = {
  clicks: 'Google clicks',
  aiImpressions: 'times shown in Google AI answers',
  aiClicks: 'clicks from Google AI answers',
  chatgpt: 'visits from ChatGPT',
  aiVisits: 'visits from all AI tools',
};

const iso = (d) => d.toISOString().slice(0, 10);
const lastDay = (ym) => iso(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)));
const addMonths = (ym, by) => iso(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + by, 1))).slice(0, 7);

/**
 * The chosen month and the one before. A month that is still running is compared with
 * the same number of days of the month before. Default: the last finished month.
 */
export function periodFor(month, now = new Date()) {
  const latest = iso(new Date(now.getTime() - DELAY_DAYS * 86400000));
  const newest = latest.slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => addMonths(newest, -i));
  const running = lastDay(newest) > latest ? newest : null;
  const chosen = months.includes(month) ? month : running ? months[1] : months[0];
  const complete = chosen !== running;
  const end = complete ? lastDay(chosen) : latest;
  const before = addMonths(chosen, -1);
  const sameDay = `${before}-${end.slice(8)}`;
  const prevEnd = complete || sameDay > lastDay(before) ? lastDay(before) : sameDay;
  return { months, month: chosen, complete, start: `${chosen}-01`, end, prevStart: `${before}-01`, prevEnd };
}

/** One number for both periods. `first` and `last` are the days the data covers. */
export function covered({ cur, prev, first, last }, p) {
  const state = (start, end) => (!first || first > end || last < start ? 'none' : first > start || last < end ? 'partial' : 'ok');
  const now = state(p.start, p.end);
  const before = state(p.prevStart, p.prevEnd);
  return { cur: now === 'none' ? null : cur, prev: before === 'none' ? null : prev, comparable: now === 'ok' && before === 'ok', state: now, until: now === 'partial' && last < p.end ? last : null };
}

/** Pages worth sending to the screen: the biggest, and those that changed most. */
export function pickPages(pages, top = 100, movers = 50) {
  const by = (f) => [...pages].sort((a, b) => f(b) - f(a));
  const gain = (x) => (x.prev === null ? 0 : x.cur - x.prev);
  return [...new Set([
    ...by((x) => x.cur).filter((x) => x.cur).slice(0, top),
    ...by(gain).filter((x) => gain(x) > 0).slice(0, movers),
    ...by((x) => -gain(x)).filter((x) => gain(x) < 0).slice(0, movers),
  ])];
}

/** Google lists "page" and "page#section" apart; count them as one page. */
export function joinPages(rows, prevRows) {
  const pages = new Map();
  const add = (list, views, clicks) => {
    for (const r of list) {
      const page = String(r.keys[0]).split('#')[0];
      const p = pages.get(page) || { page, cur: 0, prev: prevRows ? 0 : null, clicks: 0, prevClicks: prevRows ? 0 : null };
      p[views] += r.impressions || 0;
      p[clicks] += r.clicks || 0;
      pages.set(page, p);
    }
  };
  add(rows, 'cur', 'clicks');
  if (prevRows) add(prevRows, 'prev', 'prevClicks');
  return [...pages.values()];
}

/** What changed, straight from the numbers. */
export function standardSummary(sites) {
  const moves = [];
  let compared = false;
  for (const s of sites) {
    for (const [key, label] of Object.entries(METRICS)) {
      const m = s.metrics[key];
      if (!m?.comparable) continue;
      compared = true;
      const change = m.prev ? (m.cur - m.prev) / m.prev : m.cur ? 1 : 0;
      if (Math.max(m.cur, m.prev) < SMALL || Math.abs(change) < NOTABLE) continue;
      // ChatGPT is most of the AI visits: don't say the same thing twice
      if (key === 'aiVisits' && moves.some((x) => x.site === s.id && x.key === 'chatgpt' && x.change * change > 0)) continue;
      const size = m.prev >= SMALL ? `${change > 0 ? 'up' : 'down'} ${Math.abs(change * 100).toFixed(0)}%` : change > 0 ? 'up' : 'down';
      moves.push({ site: s.id, key, change, text: `${s.domain}: ${n(m.cur)} ${label}, ${size} from ${n(m.prev)}.` });
    }
  }
  const pick = (sign) => moves.filter((m) => m.change * sign > 0).sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 6).map((m) => m.text);
  return { compared, wins: pick(1), watch: pick(-1) };
}

/** Numbered facts for the AI; it may use nothing else. */
export function factsFor(sites, pages) {
  const facts = [];
  const add = (site, dir, text) => facts.push({ id: `F${facts.length + 1}`, site, dir, text: `${site}: ${text}` });
  for (const s of sites) {
    for (const [key, label] of Object.entries(METRICS)) {
      const m = s.metrics[key];
      if (m?.comparable) {
        const c = compareCount(m.cur, m.prev);
        add(s.domain, c.dir, `${label}: ${c.text}`);
      } else if (m && m.cur !== null) add(s.domain, 'note', `${label}: ${n(m.cur)}; the data is incomplete, so it can't be compared`);
    }
    const own = pages.filter((p) => p.websiteId === s.id && p.prev !== null && Math.max(p.cur, p.prev) >= SMALL).sort((a, b) => Math.abs(b.cur - b.prev) - Math.abs(a.cur - a.prev));
    for (const p of own.slice(0, 5)) {
      if (p.cur !== p.prev) add(s.domain, p.cur > p.prev ? 'good' : 'bad', `the page ${shortPage(p.page)} went ${p.cur > p.prev ? 'up' : 'down'} from ${n(p.prev)} to ${n(p.cur)} times shown in Google AI answers`);
    }
  }
  return facts;
}
