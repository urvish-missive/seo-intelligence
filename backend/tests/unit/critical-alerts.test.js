import { jest } from '@jest/globals';
import prisma from '../../src/config/database.js';
import { emailService } from '../../src/modules/email/email.service.js';
import { countrySurge, currentAlertTypes, errorAlerts, importantPages, suddenChange, trafficAlerts } from '../../src/modules/notifications/criticalAlerts.js';
import { checkPages, isPrivateAddress, judge, openPage, pageKey, readPage, sameText } from '../../src/modules/notifications/pageWatch.js';
import { runClientAlerts } from '../../src/modules/notifications/notification.service.js';

const day = (i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10); // day(0) = Sun 1 Nov 2026
const series = (values) => new Map(values.map((v, i) => [day(i), v]));
const flat = (n, v = 100) => Array.from({ length: n }, (_, i) => v + (i % 5));

afterEach(() => jest.restoreAllMocks());

describe('Sudden changes', () => {
  it('finds a halved or doubled day, and nothing in normal ups and downs', () => {
    expect(suddenChange(series([...flat(28), 40]), day(28), { min: 20 })).toMatchObject({ dir: 'drop', value: 40 });
    expect(suddenChange(series([...flat(28), 230]), day(28), { min: 20 })).toMatchObject({ dir: 'rise', value: 230 });
    expect(suddenChange(series([...flat(28), 65]), day(28), { min: 20 })).toBeNull();
    expect(suddenChange(series([...flat(28), 160]), day(28), { min: 20 })).toBeNull();
  });

  it('ignores quiet weekends, small websites, short history and old drops', () => {
    const weekly = Array.from({ length: 29 }, (_, i) => (i % 7 === 0 ? 30 : 100 + i));
    expect(suddenChange(series(weekly), day(28), { min: 20 })).toBeNull();
    expect(suddenChange(series([...flat(28, 8), 1]), day(28), { min: 20 })).toBeNull();
    expect(suddenChange(series([...flat(5), 10]), day(5), { min: 20 })).toBeNull();
    expect(suddenChange(series([...flat(22), 5, 5, 5, 5, 5, 5, 5]), day(28), { min: 20 })).toBeNull();
  });

  it('needs a clear country surge', () => {
    expect(countrySurge(series([...flat(28, 2), 60]), day(28), 30)).toMatchObject({ value: 60 });
    expect(countrySurge(series([...flat(28, 2), 25]), day(28), 30)).toBeNull();
    expect(countrySurge(series([...flat(28, 30), 60]), day(28), 30)).toBeNull();
  });
});

describe('Traffic alerts', () => {
  const source = (name, values, more = {}) => ({ source: name, unit: 'sessions', visits: true, min: 20, series: series(values), last: day(values.length - 1), ready: day(values.length - 1), ...more });

  it('joins all sources in one alert', () => {
    const [a, ...rest] = trafficAlerts('w1', [source('Google Analytics', [...flat(28), 20]), source('Clarity', [...flat(28), 30])], day(29));
    expect(rest).toEqual([]);
    expect(a.text).toMatch(/^Sudden traffic drop of up to 80%\. Google Analytics: 20 .*; Clarity: 30/);
  });

  it('points to the tracking code when another counter looks normal', () => {
    const [a] = trafficAlerts('w1', [source('Google Analytics', [...flat(28), 0]), source('Missive tracking', [...flat(28), 101])], day(29));
    expect(a.text).toContain('Missive tracking looked normal, so check the tracking code first');
  });

  it('does not call a half-synced day or old data a drop', () => {
    expect(trafficAlerts('w1', [source('Google Search', [...flat(28), 10], { ready: day(27) })], day(29))).toEqual([]);
    expect(trafficAlerts('w1', [source('Google Analytics', [...flat(28), 10])], day(40))).toEqual([]);
  });
});

describe('Important pages', () => {
  it('ranks by share across sources and leaves out pages without traffic', () => {
    const list = importantPages([
      { key: 'a', visits: { 'Google Analytics': 900 } },
      { key: 'b', visits: { 'Google Search': 50, Clarity: 40 } },
      { key: 'c', visits: { 'Google Analytics': 3 } },
    ]);
    expect(list.map((p) => p.key)).toEqual(['b', 'a']);
  });

  it('treats the same page from different sources as one, and skips other websites', () => {
    const key = pageKey('https://www.site.com/a/?utm=1', 'site.com').key;
    expect(pageKey('/a', 'site.com').key).toBe(key);
    expect(pageKey('https://evil.com/a', 'site.com')).toBeNull();
    expect(pageKey('https://notsite.com/', 'site.com')).toBeNull();
    expect(pageKey('//evil.com/a', 'site.com')).toBeNull();
    expect(pageKey('(not set)', 'site.com')).toBeNull();
  });

  it('reports a flood of script errors', () => {
    const own = [...flat(10).map((_, i) => ({ date: day(i), path: '/buy/', views: 50, errors: 1 })), { date: day(10), path: '/buy/', views: 50, errors: 30 }];
    expect(errorAlerts('w1', [], own, day(11))[0].text).toContain('/buy/ may be broken: 30 script errors in 50 views');
    expect(errorAlerts('w1', [], own.slice(0, -1), day(10))).toEqual([]);
  });

  it('keeps old settings working', () => {
    expect(currentAlertTypes(['country', 'traffic', 'ranking', 'sync'])).toEqual(['traffic', 'country', 'pages']);
    expect(currentAlertTypes(['traffic'])).toEqual(['traffic']);
  });
});

describe('Page check', () => {
  const text = (word, count = 120) => Array.from({ length: count }, (_, i) => `${word}${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + (i % 7))}`).join(' ');
  const html = ({ title = 'Pricing', h1 = 'Our prices', body = text('word'), head = '' } = {}) => `<html><head><title>${title}</title>${head}</head><body><nav>Menu</nav><h1>${h1}</h1><p>${body}</p><footer>2026</footer></body></html>`;
  const URL_ = 'https://site.com/pricing/';
  const ok = (opts) => ({ status: 200, finalUrl: URL_, page: readPage(html(opts), {}, URL_) });
  const kind = (now, before = ok()) => judge(now, before, '/pricing/')?.kind || null;

  it('sees deleted, broken, redirected, hidden and changed pages', () => {
    expect(kind({ status: 404 })).toBe('deleted');
    expect(kind({ status: 500 })).toBe('down');
    expect(kind({ error: 'ECONNREFUSED' })).toBe('down');
    expect(kind({ ...ok(), finalUrl: 'https://site.com/' })).toBe('redirected');
    expect(kind(ok({ head: '<meta content="noindex, follow" name="robots">' }))).toBe('hidden');
    expect(kind(ok({ head: '<link rel="canonical" href="/other/">' }))).toBe('hidden');
    expect(kind(ok({ title: 'Plans' }))).toBe('changed');
    expect(kind(ok({ body: text('new') }))).toBe('changed');
    expect(kind(ok({ body: 'short' }))).toBe('changed');
  });

  it('stays quiet for normal pages, small edits, firewalls and first looks', () => {
    expect(kind(ok())).toBeNull();
    expect(kind(ok({ body: `${text('word')} one more sentence here` }))).toBeNull();
    expect(kind({ ...ok(), finalUrl: 'http://www.site.com/pricing' })).toBeNull();
    expect(kind({ status: 403 })).toBeNull();
    expect(kind(ok({ head: '<meta name="robots" content="noindex">' }), null)).toBeNull();
    expect(sameText(['a', 'b'], ['a', 'b'])).toBe(1);
  });

  it('never opens internal addresses', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '::1', '::ffff:10.0.0.1', '::ffff:a00:1']) expect(isPrivateAddress(ip)).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(await openPage('http://127.0.0.1:1/')).toEqual({ skip: true });
    expect(await openPage('http://localhost:1/')).toEqual({ skip: true });
  });

  // A small stand-in for the page_watch table
  const table = () => {
    const rows = new Map();
    jest.spyOn(prisma, '$queryRaw').mockImplementation(async () => [...rows.values()]);
    jest.spyOn(prisma, '$executeRaw').mockImplementation(async (_, websiteId, pageId, url, snapshot, state, fails) => rows.set(pageId, { pageId, snapshot, state, fails }));
    return rows;
  };
  const page = { ...pageKey('/pricing/', 'site.com') };
  const run = (now, more = {}) => checkPages({ id: 'w1' }, [page], '2026-12-22', { open: async () => now, retryMs: 0, ...more });

  it('reports a deleted page once, and again only if it comes back and disappears', async () => {
    table();
    expect(await run(ok())).toEqual([]);
    const [first] = await run({ status: 404 });
    expect(first.text).toBe('Important page deleted. /pricing/ is gone (error 404, page not found).');
    expect(await run({ status: 404 })).toHaveLength(1); // email not sent yet: still reported
    await first.save();
    expect(await run({ status: 404 })).toEqual([]);
    expect(await run(ok())).toEqual([]);
    expect(await run({ status: 404 })).toHaveLength(1);
  });

  it('waits for a second look before saying a page is broken', async () => {
    table();
    await run(ok());
    expect(await run({ status: 502 })).toEqual([]);
    expect(await run({ status: 502 })).toHaveLength(1);
  });

  it('remembers nothing when only looking', async () => {
    const rows = table();
    expect(await run({ status: 404 }, { dryRun: true })).toHaveLength(1);
    expect(rows.size).toBe(0);
  });

  it('says nothing when this server has no internet', async () => {
    table();
    const open = async () => ({ error: 'ENOTFOUND' });
    await run(null, { open });
    expect(await run(null, { open })).toEqual([]);
  });
});

describe('Sending', () => {
  it('emails nothing when nothing is critical', async () => {
    jest.spyOn(prisma.website, 'findMany').mockResolvedValue([]);
    const send = jest.spyOn(emailService, 'sendHtmlEmail');
    expect(await runClientAlerts({ alertTypes: null, recipients: '["a@example.com"]' }, { id: 'c1', name: 'Example', workspaceId: 'ws' })).toEqual({ alerts: [], sent: false });
    expect(send).not.toHaveBeenCalled();
  });
});
