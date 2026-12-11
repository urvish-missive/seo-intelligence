// backend/src/modules/analytics/chartSummary.service.js
// Summary at the top of the Compare Tool, for exactly what is selected there:
// one series (Single source) or 2–3 series (Compare), over the chosen months.
//
// Same approach as the Insights summary (insightsSummary.service.js):
//   1. Facts are computed in code from the same monthly series the chart shows,
//      numbered F1, F2, ...
//   2. The local AI model (Ollama) only rewrites those facts and must cite them.
//   3. Every sentence is checked (numbers, months, claims) against the facts it
//      cites; sentences that fail are removed.
//   4. If the AI is unavailable, a rule-based summary is built from the facts.

import { monthlyChartService } from './monthlyChart.service.js';
import { insightsSummaryService } from './insightsSummary.service.js';
import { BadRequestError } from '../../middleware/errorHandler.js';
import logger from '../../utils/logger.js';

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map();
const inFlight = new Map();
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LETTERS = ['A', 'B', 'C'];
const SERIES_KEYS = ['source', 'metric', 'segment', 'segmentValue', 'traffic'];

const monthName = (ym) => `${M[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const pct = (cur, prev) => (prev ? ((cur - prev) / Math.abs(prev)) * 100 : null);
const pctText = (v) => `${Math.abs(v).toFixed(1).replace(/\.0$/, '')}%`;

/** "Sep–Nov 2026" or "Nov 2025–Jan 2026" */
function rangeName(first, last) {
  if (first === last) return monthName(first);
  return first.slice(0, 4) === last.slice(0, 4) ? `${M[Number(first.slice(5)) - 1]}–${monthName(last)}` : `${monthName(first)}–${monthName(last)}`;
}

/** A value as people read it, in the metric's unit. */
function fmt(v, unit) {
  if (v === null || v === undefined) return 'no data';
  if (unit === '%') return `${Number(v).toFixed(2).replace(/\.?0+$/, '')}%`;
  if (unit === 's') return `${Math.round(v)} seconds`;
  // Counts read best as whole numbers; small values (e.g. position 8.37) keep decimals
  return Number(v).toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : 2 });
}

const daysInMonth = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0).getDate();

/** Validate the ?series= list from the page: 1–3 series of known string fields. */
export function parseSeriesParam(raw) {
  let list;
  try {
    list = JSON.parse(String(raw || ''));
  } catch {
    throw new BadRequestError('series must be a JSON list.');
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > 3) throw new BadRequestError('Choose 1 to 3 series.');
  return list.map((s) => {
    if (!s || typeof s !== 'object') throw new BadRequestError('Each series must be an object.');
    const out = {};
    for (const k of SERIES_KEYS) {
      if (s[k] === undefined || s[k] === null || s[k] === '') continue;
      if (typeof s[k] !== 'string' || s[k].length > 200) throw new BadRequestError(`series.${k} must be a short text.`);
      out[k] = s[k];
    }
    if (!out.source || !out.metric) throw new BadRequestError('Each series needs a source and a metric.');
    return out;
  });
}

export class ChartSummaryService {
  /** Facts for the selected series. Series that fail to load are listed, not guessed. */
  async buildFacts(workspaceId, websiteId, series, range) {
    const results = await Promise.allSettled(
      series.map((s) =>
        monthlyChartService.getMonthlySeries(workspaceId, websiteId, {
          source: s.source,
          metric: s.metric,
          segment: s.segment,
          segmentValue: s.segmentValue,
          traffic: s.traffic,
          ...range,
        })
      )
    );
    const compare = series.length > 1;
    const facts = [];
    const missing = [];
    // short / tone / action: used by the rule-based summary only (never sent to the AI)
    const add = (area, text, extra = {}) => facts.push({ id: `F${facts.length + 1}`, area, text, ...extra });
    const loaded = [];
    let website = null;
    let startDate = range.startDate;
    let endDate = range.endDate;

    results.forEach((r, i) => {
      const letter = LETTERS[i];
      if (r.status !== 'fulfilled') {
        missing.push(compare ? `series ${letter}` : 'the selected metric');
        logger.warn(`Chart summary: series ${letter} failed: ${r.reason?.message}`);
        return;
      }
      const d = r.value;
      website = website || d.website;
      startDate = d.startDate || startDate;
      endDate = d.endDate || endDate;
      const segValue = d.segmentValue ? (d.source === 'gsc' && d.segment === 'country' ? d.segmentValue.toUpperCase() : d.segmentValue) : null;
      const name = [d.sourceLabel, d.metricLabel, segValue, d.trafficLabel].filter(Boolean).join(' ');
      const label = compare ? `Series ${letter} (${name})` : name;
      const area = compare ? `Series ${letter}` : d.metricLabel;
      const unit = d.unit;
      const lower = !!d.lowerIsBetter;
      // A change is good when it goes the right way for this metric
      const toneOf = (change) => (change === null || Math.abs(change) < 5 ? 'flat' : change > 0 !== lower ? 'good' : 'bad');
      const upDown = (change) => (change > 0 ? 'up' : 'down');
      loaded.push({ letter, label, d });

      const withData = d.series.filter((p) => p.value !== null);
      const complete = withData.filter((p) => !p.partial);
      const partial = withData.filter((p) => p.partial);
      const empty = d.series.filter((p) => p.value === null);

      if (!withData.length) {
        add(area, `${label} has no data from ${monthName(d.series[0]?.month || startDate.slice(0, 7))} to ${monthName(d.series[d.series.length - 1]?.month || endDate.slice(0, 7))}.`, {
          tone: 'bad',
          action: `Check that ${d.sourceLabel} is connected and synced for this website.`,
        });
        return;
      }

      // Overall
      const first = withData[0].month;
      const last = withData[withData.length - 1].month;
      const totalPart = d.stats.total !== null && d.stats.total !== undefined && d.usersMethod !== 'ga4_monthly_unique' && !unit ? `totalled ${fmt(d.stats.total, unit)} and ` : '';
      add(area, `From ${monthName(first)} to ${monthName(last)}, ${label} ${totalPart}averaged ${fmt(d.stats.average, unit)} a month over ${d.stats.monthsWithData} month${d.stats.monthsWithData === 1 ? '' : 's'} with data.`, {
        tone: 'info',
      });
      if (lower) add(area, `For ${d.metricLabel}, a lower number is better.`, { tone: 'info' });

      // Highest and lowest complete months
      if (complete.length >= 2) {
        const hi = complete.reduce((a, b) => (b.value > a.value ? b : a));
        const lo = complete.reduce((a, b) => (b.value < a.value ? b : a));
        add(area, `${label} was highest in ${monthName(hi.month)} (${fmt(hi.value, unit)}) and lowest in ${monthName(lo.month)} (${fmt(lo.value, unit)}).`, {
          tone: 'info',
          short: `${lower ? 'Best' : 'Highest'} month: ${monthName(lower ? lo.month : hi.month)} (${fmt(lower ? lo.value : hi.value, unit)}).`,
        });
      }

      // Last full month vs the month before
      if (complete.length >= 2) {
        const cur = complete[complete.length - 1];
        const prev = complete[complete.length - 2];
        const ch = pct(cur.value, prev.value);
        if (ch !== null) {
          const tone = toneOf(ch);
          add(
            area,
            Math.abs(ch) < 0.05
              ? `${label} in ${monthName(cur.month)} was ${fmt(cur.value, unit)}, the same as ${monthName(prev.month)}.`
              : `${label} in ${monthName(cur.month)} was ${fmt(cur.value, unit)}, ${upDown(ch)} ${pctText(ch)} from ${monthName(prev.month)} (${fmt(prev.value, unit)}).`,
            {
              tone,
              ...(tone === 'bad' ? { action: `Look into what changed in ${monthName(cur.month)} for ${label}: pages, campaigns, rankings and tracking.` } : {}),
            }
          );
        }
        // Same month last year, when it's in the range
        const lastYear = `${Number(cur.month.slice(0, 4)) - 1}${cur.month.slice(4)}`;
        const ly = complete.find((p) => p.month === lastYear);
        if (ly) {
          const chY = pct(cur.value, ly.value);
          if (chY !== null && Math.abs(chY) >= 0.05) {
            add(area, `Compared with ${monthName(lastYear)} (${fmt(ly.value, unit)}), ${label} in ${monthName(cur.month)} is ${upDown(chY)} ${pctText(chY)}.`, {
              tone: toneOf(chY),
            });
          }
        }
      }

      // Last 3 complete months vs the 3 before
      if (complete.length >= 6) {
        const l3 = complete.slice(-3);
        const p3 = complete.slice(-6, -3);
        const avg = (xs) => xs.reduce((a, p) => a + p.value, 0) / xs.length;
        const a = avg(l3);
        const b = avg(p3);
        const ch = pct(a, b);
        if (ch !== null) {
          const tone = toneOf(ch);
          add(
            area,
            `${label} averaged ${fmt(a, unit)} a month in ${rangeName(l3[0].month, l3[2].month)}, compared with ${fmt(b, unit)} in ${rangeName(p3[0].month, p3[2].month)}${Math.abs(ch) < 0.05 ? '' : ` (${upDown(ch)} ${pctText(ch)})`}.`,
            {
              tone,
              ...(tone === 'bad' ? { action: `${label} has been weaker in ${rangeName(l3[0].month, l3[2].month)} than the 3 months before; compare the top pages and traffic sources for both periods.` } : {}),
            }
          );
        }
      }

      // Whole period: first complete month to last complete month
      if (complete.length >= 3) {
        const a = complete[0];
        const b = complete[complete.length - 1];
        const ch = pct(b.value, a.value);
        if (ch !== null && Math.abs(ch) >= 0.05) {
          add(area, `Over the whole period, ${label} went from ${fmt(a.value, unit)} in ${monthName(a.month)} to ${fmt(b.value, unit)} in ${monthName(b.month)} (${upDown(ch)} ${pctText(ch)}).`, {
            tone: toneOf(ch),
          });
        }
      }

      if (partial.length) {
        add(area, `${partial.map((p) => `${monthName(p.month)} (${p.daysWithData} of ${daysInMonth(p.month)} days)`).join(', ')} ${partial.length === 1 ? 'is' : 'are'} incomplete for ${label}, so ${partial.length === 1 ? 'it is' : 'they are'} left out of the comparisons.`, {
          tone: 'info',
        });
      }
      // Months before the first data are "not started yet"; gaps after it are real gaps
      const leading = empty.filter((p) => p.month < first);
      const gaps = empty.filter((p) => p.month > first);
      if (leading.length) {
        add(area, `${label} has data from ${monthName(first)}; there is no data for the ${leading.length} month${leading.length === 1 ? '' : 's'} before that in this period.`, { tone: 'info' });
      }
      if (gaps.length) {
        const shown = gaps.slice(0, 6).map((p) => monthName(p.month));
        add(area, `${label} has no data for ${shown.join(', ')}${gaps.length > 6 ? ` and ${gaps.length - 6} more months` : ''}.`, {
          tone: 'bad',
          action: `Fill the gap in ${label}: check that ${d.sourceLabel} was connected and synced for ${shown[0]}${gaps.length > 1 ? ' onwards' : ''}.`,
        });
      }
    });

    // Compare: how the series relate
    if (loaded.length > 1) {
      const a = loaded[0];
      for (const b of loaded.slice(1)) {
        if (a.d.unit === b.d.unit && a.d.stats.average && b.d.stats.average !== null) {
          const ratio = (b.d.stats.average / a.d.stats.average) * 100;
          add('Comparison', `Series ${b.letter}'s monthly average (${fmt(b.d.stats.average, b.d.unit)}) is ${ratio.toFixed(1).replace(/\.0$/, '')}% of series ${a.letter}'s (${fmt(a.d.stats.average, a.d.unit)}).`, {
            tone: 'info',
          });
        }
        // Last month both have complete data
        const bByMonth = new Map(b.d.series.filter((p) => p.value !== null && !p.partial).map((p) => [p.month, p]));
        const aComplete = a.d.series.filter((p) => p.value !== null && !p.partial && bByMonth.has(p.month));
        if (aComplete.length >= 2) {
          const cur = aComplete[aComplete.length - 1];
          const prev = aComplete[aComplete.length - 2];
          const ca = pct(cur.value, prev.value);
          const cb = pct(bByMonth.get(cur.month).value, bByMonth.get(prev.month).value);
          if (ca !== null && cb !== null) {
            const dir = (c) => (Math.abs(c) < 0.05 ? 'stayed the same' : `went ${c > 0 ? 'up' : 'down'} ${pctText(c)}`);
            const together = Math.sign(Math.round(ca)) === Math.sign(Math.round(cb));
            add('Comparison', `From ${monthName(prev.month)} to ${monthName(cur.month)}, series ${a.letter} ${dir(ca)} and series ${b.letter} ${dir(cb)}${together ? ', moving the same way' : ', moving in opposite directions'}.`, {
              tone: together ? 'info' : 'bad',
              ...(together ? {} : { action: `Series ${a.letter} and ${b.letter} moved in opposite directions in ${monthName(cur.month)}; check whether tracking changed for one of them.` }),
            });
          }
        }
      }
    }

    return { website, startDate, endDate, facts, missing, series: loaded.map((x) => ({ letter: x.letter, label: x.label })) };
  }

  /**
   * withAi=false: facts + rule-based summary only (fast).
   * withAi=true: the AI-written, fact-checked summary (slower on a local model).
   */
  async getSummary(workspaceId, websiteId, series, range, { refresh = false, withAi = true } = {}) {
    const key = [workspaceId, websiteId, JSON.stringify(series), range.startDate, range.endDate, withAi ? 'ai' : 'facts'].join('|');
    const hit = cache.get(key);
    if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
    // The same selection asked for twice while the AI is writing: wait for the first
    if (!refresh && inFlight.has(key)) return inFlight.get(key);

    const run = (async () => {
      const base = await this.buildFacts(workspaceId, websiteId, series, range);
      const stamp = { generatedAt: new Date().toISOString() };
      if (!base.facts.length) return { ...base, mode: 'none', model: null, aiError: null, summary: null, check: null, ...stamp };
      if (!withAi) return { ...base, mode: 'rules', model: null, aiError: null, summary: this.ruleBased(base.facts), check: null, ...stamp };

      try {
        const out = await insightsSummaryService.writeWithAi(base.facts, {
          intro: 'You are a careful web analytics analyst summarising a month-by-month chart for a busy marketing manager.',
          counts: 'Give 2-4 highlights, 1-4 concerns and 2-4 actions. If there is nothing for a list, return an empty list.',
          extraRules: [
            '- When a fact says a lower number is better for a metric, a fall in that metric is good news and a rise is a concern.',
            '- Months listed as incomplete are partial; never treat them as a drop.',
          ],
        });
        const { summary, check } = insightsSummaryService.verify(out.json, base.facts);
        if (!summary.headline && !summary.highlights.length && !summary.concerns.length && !summary.actions.length) {
          throw new Error('None of the AI sentences could be matched to the data.');
        }
        return { ...base, mode: 'ai', model: out.model, aiError: null, summary, check, ...stamp };
      } catch (err) {
        logger.warn(`Chart summary: AI unavailable or unusable, using rule-based summary (${err.message})`);
        return { ...base, mode: 'rules', model: null, aiError: err.message, summary: this.ruleBased(base.facts), check: null, ...stamp };
      }
    })();

    inFlight.set(key, run);
    try {
      const value = await run;
      cache.set(key, { at: Date.now(), value });
      return value;
    } finally {
      inFlight.delete(key);
    }
  }

  /** Summary built directly from the facts, used when the AI can't be used. */
  ruleBased(facts) {
    const item = (f) => ({ text: f.short || f.text, facts: [f.id] });
    // Compare: lead with how the series relate; otherwise with the period overview
    const lead = facts.find((f) => f.area === 'Comparison' && f.tone === 'info') || facts.find((f) => f.tone === 'info' && /^From /.test(f.text)) || facts[0];
    return {
      headline: lead ? { text: lead.text, facts: [lead.id] } : null,
      highlights: facts.filter((f) => f.tone === 'good').slice(0, 4).map(item),
      concerns: facts.filter((f) => f.tone === 'bad').slice(0, 4).map(item),
      actions: facts.filter((f) => f.action).slice(0, 4).map((f) => ({ text: f.action, facts: [f.id] })),
    };
  }
}

export const chartSummaryService = new ChartSummaryService();
export default chartSummaryService;
