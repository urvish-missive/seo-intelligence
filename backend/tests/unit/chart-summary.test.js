// backend/tests/unit/chart-summary.test.js
// Compare Tool AI summary: facts from the selected series, the rule-based
// fallback, and the fact check on AI sentences.

import { describe, it, expect, beforeEach, jest } from '@jest/globals';
import { monthlyChartService } from '../../src/modules/analytics/monthlyChart.service.js';
import { ChartSummaryService, parseSeriesParam } from '../../src/modules/analytics/chartSummary.service.js';
import { insightsSummaryService } from '../../src/modules/analytics/insightsSummary.service.js';

const MONTHS = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const RANGE = { startDate: '2025-12-01', endDate: '2026-11-22' };

function fakeSeries(source, sourceLabel, values, extra = {}) {
  const withData = values.filter((v) => v !== null);
  return {
    website: { id: 'w1', name: 'Example', domain: 'example.com' },
    source,
    sourceLabel,
    segment: 'none',
    segmentValue: null,
    metricLabel: 'Users',
    unit: null,
    lowerIsBetter: false,
    usersMethod: null,
    startDate: RANGE.startDate,
    endDate: RANGE.endDate,
    // The last month is the current month so far
    series: MONTHS.map((month, i) => ({ month, value: values[i], daysWithData: i === 11 ? 22 : 30, expectedDays: i === 11 ? 22 : 30, partial: i === 11 && values[i] !== null })),
    stats: {
      total: withData.reduce((a, b) => a + b, 0),
      average: Math.round(withData.reduce((a, b) => a + b, 0) / withData.length),
      monthsWithData: withData.length,
    },
    ...extra,
  };
}

const GA4 = fakeSeries('ga4', 'GA4', [120, 180, 150, 220, 260, 240, 300, 280, 330, 310, 250, 200]);
const CLARITY = fakeSeries('clarity', 'Clarity', [null, null, 90, 140, 170, 160, 210, 190, 240, 230, 260, 150]);

describe('Compare Tool summary', () => {
  let service;
  beforeEach(() => {
    service = new ChartSummaryService();
    jest.spyOn(monthlyChartService, 'getMonthlySeries').mockImplementation(async (_ws, _site, opts) => (opts.source === 'clarity' ? CLARITY : GA4));
  });

  describe('parseSeriesParam', () => {
    it('accepts 1 to 3 series and drops empty fields', () => {
      expect(parseSeriesParam('[{"source":"ga4","metric":"totalUsers","segmentValue":""}]')).toEqual([{ source: 'ga4', metric: 'totalUsers' }]);
    });
    it('rejects no series, more than 3, bad JSON and missing metric', () => {
      expect(() => parseSeriesParam('[]')).toThrow();
      expect(() => parseSeriesParam(JSON.stringify(Array(4).fill({ source: 'ga4', metric: 'x' })))).toThrow();
      expect(() => parseSeriesParam('not json')).toThrow();
      expect(() => parseSeriesParam('[{"source":"ga4"}]')).toThrow();
    });
  });

  describe('facts', () => {
    it('describes one series: total, extremes, last full month, 3-month trend, incomplete month', async () => {
      const { facts } = await service.buildFacts('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }], RANGE);
      const text = facts.map((f) => f.text).join('\n');
      expect(text).toContain('GA4 Users totalled 2,840 and averaged 237 a month over 12 months with data');
      expect(text).toContain('highest in Aug 2026 (330) and lowest in Dec 2025 (120)');
      // Nov 2026 is incomplete, so the last full month is Oct
      expect(text).toContain('GA4 Users in Oct 2026 was 250, down 19.4% from Sep 2026 (310)');
      expect(text).toContain('averaged 297 a month in Aug–Oct 2026, compared with 273 in May–Jul 2026 (up 8.5%)');
      expect(text).toContain('Nov 2026 (22 of 30 days) is incomplete');
    });

    it('treats months before a series starts as not started, not as a gap', async () => {
      const { facts } = await service.buildFacts('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }, { source: 'clarity', metric: 'distinctUsers' }], RANGE);
      const text = facts.map((f) => f.text).join('\n');
      expect(text).toContain('Series B (Clarity Users) has data from Feb 2026');
      expect(text).not.toContain('has no data for Dec 2025');
    });

    it('compares series: ratio of averages and opposite movements', async () => {
      const { facts } = await service.buildFacts('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }, { source: 'clarity', metric: 'distinctUsers' }], RANGE);
      const comparison = facts.filter((f) => f.area === 'Comparison').map((f) => f.text);
      expect(comparison).toContain("Series B's monthly average (184) is 77.6% of series A's (237).");
      expect(comparison.some((t) => t.includes('series A went down 19.4% and series B went up 13%, moving in opposite directions'))).toBe(true);
    });

    it('treats a fall as good news when lower is better', async () => {
      monthlyChartService.getMonthlySeries.mockResolvedValue(
        fakeSeries('gsc', 'Search Console', [20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 9, 9], { metricLabel: 'Average position', lowerIsBetter: true })
      );
      const { facts } = await service.buildFacts('ws', 'w1', [{ source: 'gsc', metric: 'position' }], RANGE);
      const last = facts.find((f) => f.text.includes('in Oct 2026 was 9'));
      expect(last.tone).toBe('good');
      expect(facts.some((f) => f.text === 'For Average position, a lower number is better.')).toBe(true);
    });
  });

  describe('summary', () => {
    it('builds a rule-based summary without the AI', async () => {
      const r = await service.getSummary('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }], RANGE, { withAi: false });
      expect(r.mode).toBe('rules');
      expect(r.summary.headline.text).toMatch(/^From Dec 2025 to Nov 2026/);
      expect(r.summary.concerns.map((c) => c.text)).toContain('GA4 Users in Oct 2026 was 250, down 19.4% from Sep 2026 (310).');
      expect(r.summary.actions[0].text).toMatch(/Look into what changed in Oct 2026/);
    });

    it('falls back to the rule-based summary when the AI fails', async () => {
      jest.spyOn(insightsSummaryService, 'writeWithAi').mockRejectedValueOnce(new Error('Ollama is not running'));
      const r = await service.getSummary('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }], { ...RANGE, endDate: '2026-11-21' }, { withAi: true });
      expect(r.mode).toBe('rules');
      expect(r.aiError).toBe('Ollama is not running');
    });

    it('keeps AI sentences backed by the facts and removes the rest', async () => {
      jest.spyOn(insightsSummaryService, 'writeWithAi').mockImplementationOnce(async () => ({
        model: 'test-model',
        json: {
          headline: 'GA4 Users averaged 237 a month from Dec 2025 to Nov 2026 [F1]',
          highlights: ['Users went from 120 in Dec 2025 to 250 in Oct 2026, up 108.3% [F5]', 'Users hit 400 in Aug 2026 [F2]'],
          concerns: ['Users fell 19.4% in Oct 2026 [F3]'],
          actions: ['Investigate what changed in Oct 2026 [F3]', 'Increase the ad budget'],
        },
      }));
      const r = await service.getSummary('ws', 'w1', [{ source: 'ga4', metric: 'totalUsers' }], { ...RANGE, endDate: '2026-11-20' }, { withAi: true });
      expect(r.mode).toBe('ai');
      expect(r.summary.highlights.map((h) => h.text)).toEqual(['Users went from 120 in Dec 2025 to 250 in Oct 2026, up 108.3%']);
      expect(r.check.removed.map((x) => x.text)).toEqual(expect.arrayContaining(['Users hit 400 in Aug 2026', 'Increase the ad budget']));
    });
  });
});
