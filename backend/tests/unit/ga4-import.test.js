// backend/tests/unit/ga4-import.test.js
import { jest } from '@jest/globals';
import prisma from '../../src/config/database.js';
import { fetchAllRows, joinSameKeys, replaceDays } from '../../src/modules/integrations/ga4/ga4Data.service.js';

describe('GA4 import', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps asking until every row is here', async () => {
    const runReport = jest.fn(async ({ requestBody: { offset } }) => ({ data: { rowCount: 5, rows: [1, 2, 3, 4, 5].slice(offset, offset + 2) } }));
    const onCall = jest.fn();
    expect(await fetchAllRows({ properties: { runReport } }, 'properties/1', { dimensions: [{ name: 'date' }] }, onCall)).toEqual([1, 2, 3, 4, 5]);
    expect(runReport.mock.calls.map(([x]) => x.requestBody.offset)).toEqual([0, 2, 4]);
    expect(onCall).toHaveBeenCalledTimes(3);
  });

  it('stops when GA4 has nothing', async () => {
    const runReport = jest.fn(async () => ({ data: {} }));
    expect(await fetchAllRows({ properties: { runReport } }, 'p', { dimensions: [] })).toEqual([]);
  });

  it('joins rows the database cannot keep apart', () => {
    const long = '/'.padEnd(200, 'x');
    const row = (page, sessions, rate, date = '2026-10-01') => ({ date, page, sessions, rate });
    const out = joinSameKeys([row(`${long}1`, 1, 1), row(`${long}2`, 3, 0), row('/A', 1, 1), row('/a', 1, 0), row('/a', 5, 1, '2026-10-02')], { page: 200 }, ['rate']);
    expect(out.map((r) => [r.sessions, r.rate])).toEqual([[4, 0.25], [2, 0.5], [5, 1]]);
  });

  it('replaces only the days it received, never splitting a day', async () => {
    const del = jest.spyOn(prisma.gA4CountryMetric, 'deleteMany').mockReturnValue({});
    const create = jest.spyOn(prisma.gA4CountryMetric, 'createMany').mockReturnValue({});
    const tx = jest.spyOn(prisma, '$transaction').mockResolvedValue([]);
    const day = (date, count) => Array.from({ length: count }, (_, i) => ({ date, country: String(i), sessions: 1 }));
    expect(await replaceDays('gA4CountryMetric', 'w', [...day('d1', 600), ...day('d2', 600), ...day('d3', 1500)])).toBe(2700);
    expect(tx).toHaveBeenCalledTimes(3);
    expect(del.mock.calls.map(([x]) => x.where)).toEqual(['d1', 'd2', 'd3'].map((d) => ({ websiteId: 'w', date: { in: [d] } })));
    expect(create.mock.calls.map(([x]) => x.data.length)).toEqual([600, 600, 1000, 500]);
    await replaceDays('gA4CountryMetric', 'w', []);
    expect(tx).toHaveBeenCalledTimes(3);
  });
});
