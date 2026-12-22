import { jest } from '@jest/globals';
import prisma from '../../src/config/database.js';
import { emailService } from '../../src/modules/email/email.service.js';
import { geminiService } from '../../src/modules/ai/services/gemini.service.js';
import { addAdvice, adviceProblem } from '../../src/modules/notifications/alertAdvice.js';
import { countrySurge, currentAlertTypes, errorAlerts, importantPages, similarPages, suddenChange, trafficAlerts } from '../../src/modules/notifications/criticalAlerts.js';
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

  it('reports script errors only when many different visitors have them', () => {
    const own = Array.from({ length: 11 }, (_, i) => ({ date: day(i), path: '/', views: 20, visitors: 15 }));
    const error = (visitorId) => ({ date: day(10), path: '/', label: 'x is not a function', target: '/js/menu.js:10', visitorId });
    expect(errorAlerts('w1', [], own, [error('a'), error('b')], day(11))).toEqual([]); // 2 visitors, however many errors
    const [a] = errorAlerts('w1', [], own, ['a', 'b', 'c', 'd', 'e', 'f'].map(error), day(11));
    expect(a.text).toContain('6 of 15 visitors had script errors');
    expect(a.text).toContain('"x is not a function" in /js/menu.js:10');
  });

  it('suggests only live pages on the same topic', async () => {
    const p = (path, clicks) => ({ ...pageKey(path, 'site.com'), visits: { 'Google Search': clicks } });
    const open = async (url) => (url.includes('old') ? { status: 404 } : { status: 200, finalUrl: url });
    const pages = [p('/softphone-features-guide/', 5), p('/old-softphone-features/', 90), p('/about/', 50)];
    expect(await similarPages('/softphone-features-business/', pages, open)).toEqual(['/softphone-features-guide/']);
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
  const page = { ...pageKey('/pricing/', 'site.com'), proven: true };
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

  it('ignores a deleted page that never worked here and that nobody really used', async () => {
    table();
    const open = async () => ({ status: 410 });
    expect(await checkPages({ id: 'w1' }, [{ ...page, proven: false }], '2026-12-22', { open, retryMs: 0 })).toEqual([]);
    expect(await checkPages({ id: 'w1' }, [page], '2026-12-22', { open, retryMs: 0 })).toHaveLength(1);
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

describe('AI advice', () => {
  const alert = { type: 'pages', kind: 'deleted', websiteName: 'Example', text: 'Important page deleted. /a/ is gone (error 410, page not found).', evidence: ['Similar live page for /a/: /b/'] };
  const answer = (steps) => ({ json: { alerts: [{ id: 'A1', meaning: 'Visitors see an error, so enquiries may be lost.', steps }] } });

  it('accepts advice that stays with the evidence', () => {
    expect(adviceProblem('Add a 301 redirect from /a/ to /b/.', alert)).toBeNull();
    expect(adviceProblem('Add a redirect to /contact/.', alert)).toContain('/contact');
    expect(adviceProblem('Open https://site.com and test the menu.', { ...alert, text: 'Error in https://site.com/js/menu.js:41' })).toBeNull();
    expect(adviceProblem('This costs 500000 visits.', alert)).toContain('500000');
    expect(adviceProblem('This happened because a plugin removed it.', alert)).toContain('certain');
    expect(adviceProblem('I checked the page and fixed it.', alert)).toContain('not done');
  });

  it('uses the AI answer, without its bad steps', async () => {
    jest.spyOn(geminiService, 'isConfigured').mockReturnValue(true);
    jest.spyOn(geminiService, 'generateJson').mockResolvedValue(answer(['Restore /a/ if this was a mistake.', 'Or redirect it to /b/.', 'Or redirect it to /made-up/.']));
    const [a] = await addAdvice('ws', [alert]);
    expect(a).toMatchObject({ writtenBy: 'Gemini', steps: ['Restore /a/ if this was a mistake.', 'Or redirect it to /b/.'] });
  });

  it('still explains the alert when the AI fails', async () => {
    jest.spyOn(geminiService, 'isConfigured').mockReturnValue(true);
    jest.spyOn(geminiService, 'generateJson').mockRejectedValue(new Error('busy'));
    const [a] = await addAdvice('ws', [alert]);
    expect(a.writtenBy).toBeNull();
    expect(a.steps.join(' ')).toContain('/b/');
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
