// backend/src/modules/analytics/insightsSummary.service.js
// "Summary" at the top of the Insights page.
//
// How it stays factual:
//   1. Facts are computed in code from the same data as the Insights sections
//      (GA4, Search Console, Clarity) and numbered F1, F2, ...
//   2. The local AI model (Ollama) only rewrites those facts as a summary, and
//      must cite the fact ids each sentence is based on.
//   3. Every sentence is checked: it must cite real fact ids, and every number
//      in it must appear in the facts it cites. Sentences that fail are removed.
//   4. If the AI is unavailable or nothing passes the check, a rule-based
//      summary is built straight from the facts instead.

import { insightsService } from './insights.service.js';
import { ollamaService } from '../ai/services/ollama.service.js';
import logger from '../../utils/logger.js';

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map();
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const n = (v) => Number(v || 0).toLocaleString('en-US');
const p = (v, d = 1) => `${Number(v || 0).toFixed(d).replace(/\.0+$/, '')}%`;
const monthName = (ym) => `${M[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const dayName = (ymd) => `${Number(ymd.slice(8))} ${M[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;
const times = (v, one, many) => `${n(v)} ${Number(v) === 1 ? one : many}`;
const secs = (s) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${Math.round(s || 0)} s`);

/** Months fully inside the range and not the current month. */
function completeMonths(months, endDate) {
  const endMonth = endDate.slice(0, 7);
  const lastDay = new Date(Number(endMonth.slice(0, 4)), Number(endMonth.slice(5)), 0).getDate();
  const endIsFull = Number(endDate.slice(8)) === lastDay;
  const current = new Date().toISOString().slice(0, 7);
  return months.filter((m) => !(m === endMonth && (!endIsFull || m === current)));
}

/** Every number written in a piece of text, normalised ("4,321" → "4321", "9.70" → "9.7"). */
function numbersIn(text) {
  return (String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => String(Number(x.replace(/,/g, ''))));
}

export class InsightsSummaryService {
  /** Facts from every Insights section. Sections that fail are listed, not guessed. */
  async buildFacts(workspaceId, websiteId, range) {
    const [visitors, channels, ai, forms, pages] = await Promise.allSettled([
      insightsService.getVisitors(workspaceId, websiteId, range),
      insightsService.getChannels(workspaceId, websiteId, range),
      insightsService.getAiVisitors(workspaceId, websiteId, range),
      insightsService.getForms(workspaceId, websiteId, range),
      insightsService.getPages(workspaceId, websiteId, range),
    ]);
    const ok = (r) => (r.status === 'fulfilled' ? r.value : null);
    const base = ok(visitors) || ok(channels) || ok(ai) || ok(forms) || ok(pages);
    const facts = [];
    // short: a compact label for the rule-based summary (never sent to the AI)
    const add = (area, text, short) => facts.push({ id: `F${facts.length + 1}`, area, text, ...(short ? { short } : {}) });
    const missing = [];
    // Headline numbers for the tiles at the top (straight from the same data)
    const stats = {};

    const v = ok(visitors);
    if (v) {
      const total = v.new.users + v.returning.users;
      Object.assign(stats, { users: total, newUsers: v.new.users, returningUsers: v.returning.users, returningShare: v.returningShare });
      add('Visitors', `From ${dayName(v.startDate)} to ${dayName(v.endDate)}, GA4 counted ${n(total)} users: ${n(v.new.users)} new and ${n(v.returning.users)} returning (${p(v.returningShare)} returning).`);
      add('Visitors', `New visitors: ${p(v.new.engagementRate)} engagement rate, ${secs(v.new.avgEngagementTimeSec)} average engagement time, ${p(v.new.keyEventRate, 2)} of their sessions had a key event.`);
      add('Visitors', `Returning visitors: ${p(v.returning.engagementRate)} engagement rate, ${secs(v.returning.avgEngagementTimeSec)} average engagement time, ${p(v.returning.keyEventRate, 2)} of their sessions had a key event.`);
      const full = completeMonths(v.monthly.map((m) => m.month), v.endDate);
      const last = v.monthly.find((m) => m.month === full[full.length - 1]);
      const prev = v.monthly.find((m) => m.month === full[full.length - 2]);
      if (last && prev) {
        add('Visitors', `${monthName(last.month)} had ${n(last.new)} new and ${n(last.returning)} returning users; ${monthName(prev.month)} had ${n(prev.new)} new and ${n(prev.returning)} returning.`);
      }
    } else missing.push('visitors (GA4)');

    const c = ok(channels);
    if (c) {
      stats.sessions = c.channels.reduce((sum, ch) => sum + ch.sessions, 0);
      if (c.channels[0]) stats.topChannel = { name: c.channels[0].channel, share: c.channels[0].share };
      const org = c.channels.find((ch) => ch.channel === 'Organic Search');
      if (org) stats.organic = { sessions: org.sessions, change3m: org.status === 'too_little_data' ? null : org.change3m };
      for (const ch of c.channels.slice(0, 5)) {
        add('Channels', `${ch.channel}: ${n(ch.sessions)} sessions (${p(ch.share)} of all sessions), ${p(ch.engagementRate)} engagement rate, ${n(ch.keyEvents)} key events.`);
      }
      for (const note of c.patterns.filter((x) => !/need at least/i.test(x.text))) add('Channel trends', note.text);
    } else missing.push('channels (GA4)');

    const a = ok(ai);
    if (a) {
      stats.ai = { sessions: a.totals.sessions, share: a.totals.shareOfAllSessions };
      if (a.totals.sessions > 0) {
        add('AI visitors', `AI tools sent ${n(a.totals.sessions)} sessions from ${n(a.totals.users)} users, which is ${p(a.totals.shareOfAllSessions, 2)} of all sessions, with a ${p(a.totals.engagementRate)} engagement rate.`);
        const top = a.platforms.slice(0, 3).map((x) => `${x.platform} ${n(x.sessions)}`).join(', ');
        if (top) add('AI visitors', `Sessions by AI tool: ${top}.`);
        if (a.pages[0]) add('AI visitors', `The page AI visitors land on most is ${a.pages[0].path || a.pages[0].page} with ${n(a.pages[0].sessions)} sessions.`);
      } else add('AI visitors', 'No visits from AI tools were recorded in this period.');
    } else missing.push('AI visitors (GA4)');

    const f = ok(forms);
    if (f) {
      if (f.tracking.formStart || f.tracking.formSubmit) {
        add('Forms', `Forms were started ${times(f.totals.started, 'time', 'times')} and submitted ${times(f.totals.submitted, 'time', 'times')}${f.totals.abandonRate !== null ? ` (${p(f.totals.abandonRate)} of starts were not submitted)` : ''}.`);
      } else if (f.tracking.thankYouEvent) {
        add('Forms', `Form start and submit events are not tracked; the thank-you event fired ${times(f.totals.thankYou, 'time', 'times')}.`);
      } else add('Forms', 'No form events (form_start, form_submit) are tracked in GA4 for this period.');
    } else missing.push('forms (GA4)');

    const pg = ok(pages);
    if (pg) {
      add('Pages', `${n(pg.totalPages)} pages had views or search impressions. Site averages: ${p(pg.siteAverages.engagementRate)} engagement rate, ${p(pg.siteAverages.scroll90Rate)} of page views reach 90% scroll, ${p(pg.siteAverages.ctr, 2)} search click-through rate.`);
      for (const r of [...pg.pages].sort((x, y) => y.views - x.views).slice(0, 5)) {
        const search = r.impressions ? `, ${times(r.impressions, 'search impression', 'search impressions')}, ${times(r.clicks, 'click', 'clicks')}${r.position ? `, average position ${r.position}` : ''}` : '';
        add('Top pages', `${r.path}: ${n(r.views)} views, ${r.engagementRate !== null ? `${p(r.engagementRate)} engagement rate` : 'no engagement data'}${search}.`);
      }
      stats.pagesToFix = pg.needsAttention.length;
      for (const r of pg.needsAttention.slice(0, 5)) {
        add('Pages to fix', `${r.path}: ${r.issues.map((i) => `${i.label}. ${i.detail}`).join(' ')}`, `Improve ${r.path}: ${r.issues.map((i) => i.label.charAt(0).toLowerCase() + i.label.slice(1)).join(', ')}.`);
      }
    } else missing.push('pages (GA4 / Search Console)');

    return {
      website: base?.website || null,
      startDate: base?.startDate || range.startDate,
      endDate: base?.endDate || range.endDate,
      facts,
      missing,
      stats,
    };
  }

  /**
   * withAi=false: facts + rule-based summary only (seconds).
   * withAi=true: the AI-written, fact-checked summary (can take minutes on a local model).
   */
  async getSummary(workspaceId, websiteId, range, { refresh = false, withAi = true } = {}) {
    const key = [websiteId, range.startDate, range.endDate, withAi ? 'ai' : 'facts'].join('|');
    const hit = cache.get(key);
    if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;

    const { website, startDate, endDate, facts, missing, stats } = await this.buildFacts(workspaceId, websiteId, range);
    if (!facts.length) {
      return { website, startDate, endDate, facts, missing, stats, mode: 'none', summary: null, check: null, generatedAt: new Date().toISOString() };
    }

    let summary = null;
    let check = null;
    let mode = 'ai';
    let aiError = null;
    let model = null;
    if (!withAi) {
      const value = { website, startDate, endDate, facts, missing, stats, mode: 'rules', model: null, aiError: null, summary: this.ruleBased(facts), check: null, generatedAt: new Date().toISOString() };
      cache.set(key, { at: Date.now(), value });
      return value;
    }
    try {
      const out = await this.writeWithAi(facts);
      model = out.model;
      ({ summary, check } = this.verify(out.json, facts));
      if (!summary.highlights.length && !summary.concerns.length && !summary.actions.length) {
        throw new Error('None of the AI sentences could be matched to the data.');
      }
    } catch (err) {
      aiError = err.message;
      logger.warn(`Insights summary: AI unavailable or unusable, using rule-based summary (${err.message})`);
      mode = 'rules';
      summary = this.ruleBased(facts);
    }

    const value = { website, startDate, endDate, facts, missing, stats, mode, model, aiError, summary, check, generatedAt: new Date().toISOString() };
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Ask the local model to rewrite the facts. Returns parsed JSON.
   * The Compare Tool summary passes its own intro, list sizes and extra rules.
   */
  async writeWithAi(facts, { intro, counts, extraRules = [] } = {}) {
    const system = [
      intro || 'You are a careful web analytics analyst writing for a busy marketing manager.',
      'You will receive FACTS, each with an id like F1. They are the only information you have.',
      'Rules:',
      '- Use ONLY the facts. Do not add, estimate, round, calculate or guess any number.',
      '- Copy every number exactly as it is written in the fact.',
      '- Every sentence must end with the ids of the facts it uses, in square brackets, e.g. [F2][F5].',
      '- If something is not in the facts, do not mention it.',
      '- Recommended actions must follow directly from a cited fact.',
      '- Highlights are good news only. Problems, drops and low numbers go in concerns. Do not repeat a point in two lists.',
      '- Do not call anything the highest, lowest, best or worst unless a fact says so.',
      ...extraRules,
      'Return JSON only, in this shape:',
      '{"headline": "one sentence [F1]", "highlights": ["sentence [F..]"], "concerns": ["sentence [F..]"], "actions": ["sentence [F..]"]}',
      counts || 'Give 3-6 highlights, 2-5 concerns and 3-5 actions.',
    ].join('\n');
    const user = `FACTS:\n${facts.map((f) => `${f.id} (${f.area}): ${f.text}`).join('\n')}`;
    const res = await ollamaService.chat(
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      { format: 'json', temperature: 0.1 }
    );
    let json;
    try {
      json = JSON.parse(res.content);
    } catch {
      throw new Error('The AI reply was not valid JSON.');
    }
    return { json, model: res.model };
  }

  /**
   * Keep only sentences that cite real facts and that the cited facts back up:
   * every number, every named channel / AI tool / page, every month, and any
   * superlative ("highest", "steady"...) must appear in the facts it cites.
   */
  verify(json, facts) {
    const byId = new Map(facts.map((f) => [f.id, f]));
    const removed = [];
    let kept = 0;

    // Names that must not be attached to the wrong fact
    const names = new Set();
    for (const f of facts) {
      if (f.area === 'Channels') names.add(f.text.split(':')[0].trim());
      const tools = f.text.match(/Sessions by AI tool: (.*)\./);
      if (tools) tools[1].split(', ').forEach((t) => names.add(t.replace(/\s[\d,]+$/, '').trim()));
    }
    const nameList = [...names].filter(Boolean).sort((a, b) => b.length - a.length);
    const pathsIn = (text) => (String(text).match(/(?:^|[\s(,])(\/[a-z0-9\-_/.]*)/gi) || []).map((m) => m.trim().replace(/^[(,]/, '').replace(/[.,)]+$/, ''));
    const monthsIn = (text) => (String(text).match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/g) || []).map((m) => m.slice(0, 3));
    const CLAIMS = ['highest', 'lowest', 'best', 'worst', 'most', 'least', 'largest', 'smallest', 'biggest', 'steady', 'steadily', 'significant', 'significantly', 'consistent', 'consistently', 'majority', 'all channels', 'every'];

    const unsupported = (text, ids) => {
      const source = ids.map((id) => byId.get(id).text).join(' ');
      const lower = source.toLowerCase();
      const problems = [];
      const allowedNums = new Set(numbersIn(source));
      const badNums = numbersIn(text).filter((x) => !allowedNums.has(x));
      if (badNums.length) problems.push(`number${badNums.length > 1 ? 's' : ''} ${badNums.join(', ')} not found in the data it cited`);
      // Channel / AI tool names (longest first, so "Organic Social" isn't read as "Organic")
      let rest = text;
      for (const name of nameList) {
        const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (re.test(rest)) {
          if (!re.test(source)) problems.push(`mentions ${name}, which the data it cited is not about`);
          rest = rest.replace(new RegExp(re.source, 'gi'), ' ');
        }
      }
      const sourcePaths = new Set(pathsIn(source));
      const badPaths = pathsIn(text).filter((pth) => !sourcePaths.has(pth));
      if (badPaths.length) problems.push(`mentions ${badPaths.join(', ')}, which the data it cited is not about`);
      const srcMonths = new Set(monthsIn(source));
      const badMonths = [...new Set(monthsIn(text))].filter((m) => !srcMonths.has(m));
      if (badMonths.length) problems.push(`mentions ${badMonths.join(', ')}, which is not in the data it cited`);
      // A period like "Sep–Nov 2026" must not be shortened to "Nov 2026"
      for (const [range, , end, year] of source.matchAll(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[–-](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4})/g)) {
        const single = new RegExp(`(^|[^–-])\\b${end}[a-z]* ${year}`);
        const hasRange = text.includes(range) || text.includes(range.replace('–', '-'));
        if (single.test(text) && !hasRange && !source.replace(range, '').includes(`${end} ${year}`)) {
          problems.push(`describes the period ${range} as ${end} ${year} only`);
        }
      }
      const claims = CLAIMS.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(text) && !new RegExp(`\\b${w}\\b`, 'i').test(lower));
      if (claims.length) problems.push(`says "${claims.join('", "')}", which the data does not say`);
      return problems;
    };
    const clean = (raw, section) => {
      if (typeof raw !== 'string' || !raw.trim()) return null;
      const ids = [...new Set((raw.match(/F\d+/g) || []).filter((id) => byId.has(id)))];
      const text = raw
        .replace(/\s*\[(?:\s*F\d+\s*[,;]?\s*)+\]/g, '')
        .replace(/\s*\(\s*(?:F\d+\s*[,;]?\s*)+\)/g, '')
        .replace(/\s+([.,;:])/g, '$1')
        .trim();
      // Small models sometimes answer with only a reference, e.g. "[F3]"
      if (!/[a-z]/i.test(text.replace(/\bF\d+\b/g, ''))) return null;
      if (!ids.length) {
        removed.push({ section, text, reason: 'did not say which data it was based on' });
        return null;
      }
      const problems = unsupported(text, ids);
      if (problems.length) {
        removed.push({ section, text, reason: problems.join('; ') });
        return null;
      }
      kept += 1;
      return { text, facts: ids };
    };
    const list = (arr, section) => (Array.isArray(arr) ? arr.map((x) => clean(x, section)).filter(Boolean) : []);
    const summary = {
      headline: clean(json.headline, 'headline'),
      highlights: list(json.highlights, 'highlights'),
      concerns: list(json.concerns, 'concerns'),
      actions: list(json.actions, 'actions'),
    };
    // A point already listed as a concern is not also a highlight
    const concernFacts = new Set(summary.concerns.flatMap((c) => c.facts));
    summary.highlights = summary.highlights.filter((h) => {
      const dup = h.facts.every((id) => concernFacts.has(id));
      if (dup) {
        removed.push({ section: 'highlights', text: h.text, reason: 'repeats a point already listed under concerns' });
        kept -= 1;
      }
      return !dup;
    });
    return { summary, check: { kept, removed } };
  }

  /** Summary built directly from the facts, used when the AI can't be used. */
  ruleBased(facts) {
    const by = (area) => facts.filter((f) => f.area === area);
    const item = (f) => ({ text: f.short || f.text, facts: [f.id] });
    const trends = by('Channel trends');
    const isBad = (f) => /declining|sudden drop|sudden spike|low engagement/i.test(f.text);
    const isGood = (f) => /is growing|new source|brings the most|converts best/i.test(f.text);
    // Forms only count as a concern when untracked or most starts are abandoned
    const formConcern = by('Forms').filter((f) => {
      if (/not tracked/i.test(f.text)) return true;
      const m = f.text.match(/\(([\d.]+)% of starts were not submitted\)/);
      return m && Number(m[1]) >= 50;
    });
    return {
      headline: facts[0] ? item(facts[0]) : null,
      highlights: [...trends.filter(isGood).slice(0, 4), ...by('AI visitors').filter((f) => /^AI tools sent/.test(f.text))].map(item),
      concerns: [...trends.filter(isBad).slice(0, 3), ...formConcern].map(item),
      actions: by('Pages to fix').slice(0, 4).map(item),
    };
  }
}

export const insightsSummaryService = new InsightsSummaryService();
export default insightsSummaryService;
