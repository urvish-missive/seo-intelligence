// backend/tests/unit/ai-search.test.js
import { jest } from '@jest/globals';
import prisma from '../../src/config/database.js';
import { covered, factsFor, joinPages, periodFor, pickPages, standardSummary } from '../../src/modules/aiSearch/aiSearchData.js';
import { aiSearchService } from '../../src/modules/aiSearch/aiSearch.service.js';
import { gscAiImportService } from '../../src/modules/integrations/gsc/gscAiImport.service.js';

const at = (d) => new Date(`${d}T12:00:00Z`);
const m = (cur, prev, comparable = true) => ({ cur, prev, comparable });

describe('AI Search', () => {
  afterEach(() => jest.restoreAllMocks());

  it('opens on the last finished month and compares whole months', () => {
    expect(periodFor(undefined, at('2026-12-24'))).toMatchObject({ month: '2026-11', complete: true, start: '2026-11-01', end: '2026-11-30', prevStart: '2026-10-01', prevEnd: '2026-10-31' });
    // On the 2nd, last month's final days are not in yet
    expect(periodFor(undefined, at('2027-01-02')).month).toBe('2026-11');
    expect(periodFor('nonsense', at('2027-01-03')).month).toBe('2026-12');
  });

  it('compares a running month with the same days of the month before', () => {
    expect(periodFor('2026-12', at('2026-12-24'))).toMatchObject({ complete: false, end: '2026-12-21', prevStart: '2026-11-01', prevEnd: '2026-11-21' });
    expect(periodFor('2027-03', at('2027-04-02'))).toMatchObject({ end: '2027-03-30', prevEnd: '2027-02-28' });
  });

  it('does not compare when days are missing', () => {
    const p = periodFor('2026-11', at('2026-12-24'));
    expect(covered({ cur: 5, prev: 4, first: '2026-01-01', last: '2026-12-08' }, p)).toMatchObject({ cur: 5, prev: 4, comparable: true });
    expect(covered({ cur: 5, prev: 4, first: '2026-10-10', last: '2026-12-08' }, p)).toMatchObject({ comparable: false, until: null });
    expect(covered({ cur: 5, prev: 4, first: '2026-01-01', last: '2026-11-20' }, p)).toMatchObject({ comparable: false, state: 'partial', until: '2026-11-20' });
    expect(covered({ cur: 0, prev: 0 }, p)).toMatchObject({ cur: null, prev: null, state: 'none' });
  });

  it('joins page sections and keeps the biggest and most changed pages', () => {
    const row = (page, impressions) => ({ keys: [page], impressions, clicks: 1 });
    const pages = joinPages([row('https://a.com/x', 5), row('https://a.com/x#part', 3), row('https://a.com/y', 1)], [row('https://a.com/z', 9)]);
    expect(pages).toEqual([
      { page: 'https://a.com/x', cur: 8, prev: 0, clicks: 2, prevClicks: 0 },
      { page: 'https://a.com/y', cur: 1, prev: 0, clicks: 1, prevClicks: 0 },
      { page: 'https://a.com/z', cur: 0, prev: 9, clicks: 0, prevClicks: 1 },
    ]);
    expect(pickPages(pages, 1, 1).map((p) => p.page.at(-1))).toEqual(['x', 'z']);
    expect(joinPages([row('https://a.com/x', 5)], null)[0].prev).toBeNull();
  });

  it('reports clear changes only, and gives the AI no comparison for missing data', () => {
    const sites = [{ id: '1', domain: 'a.com', metrics: { clicks: m(150, 100), aiImpressions: m(50, 100), aiClicks: m(3, 1), chatgpt: m(40, 0), aiVisits: m(500, 10, false) } }];
    expect(standardSummary(sites)).toEqual({
      compared: true,
      wins: ['a.com: 40 visits from ChatGPT, up from 0.', 'a.com: 150 Google clicks, up 50% from 100.'],
      watch: ['a.com: 50 times shown in Google AI answers, down 50% from 100.'],
    });
    sites[0].metrics.aiVisits = m(50, 1);
    expect(standardSummary(sites).wins).toHaveLength(2);
    sites[0].metrics.aiVisits = m(500, 10, false);
    const facts = factsFor(sites, [{ websiteId: '1', page: 'https://a.com/p', cur: 30, prev: 60 }]);
    expect(facts.map((f) => f.dir)).toEqual(['good', 'bad', null, 'good', 'note', 'bad']);
    expect(facts.at(-1).text).toBe('a.com: the page /p went down from 60 to 30 times shown in Google AI answers');
  });

  it('shows members only their own full websites, without the shared comment', async () => {
    jest.spyOn(prisma.clientMember, 'findMany').mockResolvedValue([{ clientId: 'c' }]);
    jest.spyOn(prisma.membership, 'findFirst').mockResolvedValue({ allowedUrls: JSON.stringify({ w2: ['https://b.com/x'] }) });
    const find = jest.spyOn(prisma.website, 'findMany').mockResolvedValueOnce([{ id: 'w1' }, { id: 'w2' }]).mockResolvedValueOnce([]);
    const out = await aiSearchService.sites('ws', { id: 'u', role: 'member' });
    expect(find.mock.calls[1][0].where).toEqual({ workspaceId: 'ws', id: { in: ['w1'] } });
    expect(out.all).toBe(false);
  });

  it('saves only new or changed days from Google', async () => {
    jest.spyOn(prisma.gSCAiDailyMetric, 'findMany').mockResolvedValue([{ date: '2026-12-01', clicks: 1, impressions: 10 }, { date: '2026-12-02', clicks: 0, impressions: 5 }]);
    jest.spyOn(prisma.gSCAiDailyMetric, 'deleteMany').mockReturnValue({});
    const create = jest.spyOn(prisma.gSCAiDailyMetric, 'createMany').mockReturnValue({});
    jest.spyOn(prisma, '$transaction').mockResolvedValue([]);
    const days = [{ date: '2026-12-01', clicks: 1, impressions: 10 }, { date: '2026-12-02', clicks: 1, impressions: 7 }, { date: '2026-12-03', clicks: 0, impressions: 2 }];
    expect(await gscAiImportService.saveDays('w', days)).toBe(2);
    expect(create.mock.calls[0][0].data.map((d) => d.date)).toEqual(['2026-12-02', '2026-12-03']);
  });
});
