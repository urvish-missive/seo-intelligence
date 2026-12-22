// backend/tests/unit/email-ai-summary.test.js
// AI summary in client emails: Gemini first (key 1, then key 2), Ollama as backup.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import { GeminiService, geminiService } from '../../src/modules/ai/services/gemini.service.js';
import { ollamaService } from '../../src/modules/ai/services/ollama.service.js';
import { aiChatService } from '../../src/modules/ai/services/ai-chat.service.js';
import { aiSummary, buildFacts, checkSummary, problemWith, ruleSummary } from '../../src/modules/notifications/emailSummary.js';
import { isContactPage, problemPages, standouts } from '../../src/modules/notifications/emailTracking.js';
import { biggestMoves, sameCoverage, sourceName } from '../../src/modules/notifications/notification.service.js';
import logger from '../../src/utils/logger.js';

const good = {
  headline: { text: 'Sessions grew to 120.', facts: ['F2'] },
  wins: [{ text: 'Sessions rose to 120.', facts: ['F2'] }],
  watch: [],
  actions: [{ text: 'Keep checking sessions.', facts: ['F2'] }],
};
const reply = (json, status = 'completed') => ({
  data: {
    status,
    model: 'gemini-3.5-flash-lite',
    steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(json) }] }],
    usage: { total_input_tokens: 500, total_output_tokens: 200, total_thought_tokens: 100 },
  },
});
const httpError = (status, message) => Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: { error: { message } } } });

afterEach(() => jest.restoreAllMocks());

describe('Gemini service', () => {
  const ask = { system: 's', input: 'i', schema: { type: 'object' } };

  it('is off without a key', () => {
    expect(new GeminiService({ keys: ['', undefined] }).isConfigured()).toBe(false);
  });

  it('sends the key in a header, does not store the data, and reads the JSON answer', async () => {
    const post = jest.spyOn(axios, 'post').mockResolvedValue(reply(good));
    const res = await new GeminiService({ keys: ['key-one'] }).generateJson(ask);
    expect(res).toMatchObject({ json: good, inputTokens: 500, outputTokens: 300 });
    const [url, body, config] = post.mock.calls[0];
    expect(url).not.toContain('key-one');
    expect(body.store).toBe(false);
    expect(config.headers['x-goog-api-key']).toBe('key-one');
  });

  it('uses key 2 when key 1 fails, without logging the key', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
    const post = jest.spyOn(axios, 'post').mockRejectedValueOnce(httpError(429, 'Quota used up for key-one')).mockResolvedValueOnce(reply(good));
    const res = await new GeminiService({ keys: ['key-one', 'key-two'] }).generateJson(ask);
    expect(res.json).toEqual(good);
    expect(post.mock.calls[1][2].headers['x-goog-api-key']).toBe('key-two');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('key-one');
  });

  it('tries again once when Gemini is busy', async () => {
    const post = jest.spyOn(axios, 'post').mockRejectedValueOnce(httpError(503, 'busy')).mockResolvedValueOnce(reply(good));
    expect((await new GeminiService({ keys: ['key-one'], busyWaitMs: 1 }).generateJson(ask)).json).toEqual(good);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('shows the reason when Google sends the error as a list', async () => {
    const err = httpError(400, '');
    err.response.data = [{ error: { message: 'API key not valid.' } }];
    jest.spyOn(axios, 'post').mockRejectedValue(err);
    await expect(new GeminiService({ keys: ['key-one'] }).generateJson(ask)).rejects.toThrow('Gemini (HTTP 400): API key not valid.');
  });

  it('rejects an answer that was cut off', async () => {
    jest.spyOn(axios, 'post').mockResolvedValue(reply(good, 'incomplete'));
    await expect(new GeminiService({ keys: ['key-one'] }).generateJson(ask)).rejects.toThrow('incomplete');
  });
});

describe('Email AI summary', () => {
  const nums = (sessions) => ({ hasGa: true, hasGsc: false, sessions, organicSessions: 50, conversions: 5 });
  const sites = [{ name: 'Example', cur: nums(120), prev: nums(100), countries: [], pages: [] }];
  const run = () => aiSummary('w1', 'Example Ltd', 'Weekly', sites);
  let ollama;

  beforeEach(() => {
    jest.spyOn(aiChatService, 'resolveModelOptions').mockResolvedValue({});
    ollama = jest.spyOn(ollamaService, 'chat').mockResolvedValue({ content: JSON.stringify(good) });
    jest.spyOn(geminiService, 'isConfigured').mockReturnValue(true);
  });

  it('uses Gemini and removes sentences with made-up numbers', async () => {
    jest.spyOn(geminiService, 'generateJson').mockResolvedValue({ json: { ...good, wins: [...good.wins, { text: 'Revenue hit 98765.', facts: ['F2'] }] } });
    const out = await run();
    expect(out).toMatchObject({ source: 'ai', headline: 'Sessions grew to 120.', wins: ['Sessions rose to 120.'] });
    expect(ollama).not.toHaveBeenCalled();
  });

  it('falls back to Ollama when Gemini fails or its answer fails the fact check', async () => {
    const gemini = jest.spyOn(geminiService, 'generateJson').mockRejectedValueOnce(new Error('down'));
    expect((await run()).source).toBe('ai');
    gemini.mockResolvedValue({ json: { ...good, wins: [{ text: 'Up 98765.', facts: ['F2'] }] } });
    expect((await run()).wins).toEqual(['Sessions rose to 120.']);
    expect(ollama).toHaveBeenCalledTimes(2);
  });

  it('asks Gemini once to correct itself when the headline was wrong', async () => {
    const gemini = jest.spyOn(geminiService, 'generateJson').mockResolvedValueOnce({ json: { ...good, headline: { text: 'Sessions fell to 120.', facts: ['F2'] } } }).mockResolvedValueOnce({ json: good });
    expect((await run()).headline).toBe('Sessions grew to 120.');
    expect(gemini.mock.calls[1][0].input).toContain('says something went down');
    expect(gemini).toHaveBeenCalledTimes(2);
  });

  it('does not ask the AI when there is no clear change to describe', async () => {
    const gemini = jest.spyOn(geminiService, 'generateJson');
    const same = [{ ...sites[0], prev: nums(120) }];
    expect(await aiSummary('w1', 'Example Ltd', 'Weekly', same)).toBeNull();
    expect(gemini).not.toHaveBeenCalled();
  });

  it('does not call Gemini without a key', async () => {
    geminiService.isConfigured.mockReturnValue(false);
    const gemini = jest.spyOn(geminiService, 'generateJson');
    expect((await run()).source).toBe('ai');
    expect(gemini).not.toHaveBeenCalled();
  });

  it('returns null (standard summary) when both fail', async () => {
    jest.spyOn(geminiService, 'generateJson').mockRejectedValue(new Error('down'));
    ollama.mockRejectedValue(new Error('offline'));
    expect(await run()).toBeNull();
  });
});

describe('Facts', () => {
  const zero = { hasGa: true, hasGsc: true, sessions: 0, organicSessions: 0, conversions: 0, clicks: 0, impressions: 0, ctr: null, position: null };
  const site = (cur, prev, more = {}) => ({ name: 'Example', cur: { ...zero, ...cur }, prev: { ...zero, ...prev }, countries: [], pages: [], ...more });
  const find = (s, part) => buildFacts([s]).find((f) => f.text.includes(part));

  it('does not call tiny or very small changes a trend', () => {
    expect(find(site({ conversions: 0 }, { conversions: 1 }), 'conversions')).toMatchObject({ dir: null, text: expect.stringContaining('too small') });
    expect(find(site({ sessions: 1010 }, { sessions: 1000 }), 'total sessions').dir).toBe('flat');
  });

  it('treats a higher position number as worse', () => {
    const f = find(site({ position: 26 }, { position: 23.2 }), 'average Google position');
    expect(f.dir).toBe('bad');
    expect(f.text).toContain('worse than 23.2');
  });

  it('does not compare a half-synced period', () => {
    const s = site({ sessions: 249, clicks: 18 }, { sessions: 1130, clicks: 47 }, { compare: { ga: false, gsc: false } });
    const facts = buildFacts([s]);
    expect(facts.some((f) => f.dir === 'bad' || f.dir === 'good')).toBe(false);
    expect(facts.map((f) => f.text).join()).not.toMatch(/down|1,130/);
    expect(ruleSummary([s], 'Weekly')).toMatchObject({ watch: [], headline: expect.stringContaining('not complete yet') });
  });

  it('names traffic sources in plain words', () => {
    expect(sourceName('google', 'cpc')).toBe('Google paid ads');
    expect(sourceName('google', 'organic')).toBe('Google organic search');
    expect(sourceName('(direct)', '(none)')).toBe('direct visits');
  });

  it('says so when there is no data at all', () => {
    const s = site({ hasGa: false, hasGsc: false }, {}, { compare: { ga: false, gsc: false } });
    expect(ruleSummary([s], 'Weekly').headline).toContain('no data has been synced');
  });

  it('finds the biggest moves and skips breakdowns that cover the periods differently', () => {
    const cur = new Map([['/a', 50], ['/b', 5], ['/c', 21]]);
    const prev = new Map([['/a', 20], ['/b', 30], ['/c', 20]]);
    expect(biggestMoves(cur, prev, 4)).toEqual([{ name: '/a', cur: 50, prev: 20 }, { name: '/b', cur: 5, prev: 30 }]);
    expect(sameCoverage(cur, prev, 80, 75)).toBe(true);
    expect(sameCoverage(cur, new Map(), 80, 75)).toBe(false);
    expect(sameCoverage(new Map([['x', 218]]), new Map([['x', 137]]), 359, 359)).toBe(false);
  });
});

describe('Missive tracking and insights', () => {
  const base = { hasGa: true, hasGsc: false, sessions: 0, organicSessions: 0, conversions: 0, clicks: 0, impressions: 0, ctr: null, position: null };
  const totals = { visitors: 300, forms: 40, contacts: 2, purchases: 0, sessions: 400, conversionRate: 10 };
  const tracking = {
    cur: totals,
    prev: { ...totals, visitors: 200 },
    comparable: true,
    channels: [{ name: 'Organic Search', visits: 200, converted: 32 }, { name: 'Paid Search', visits: 200, converted: 8 }],
    landingPages: [{ name: '/contact/', visits: 80, converted: 40 }, { name: '/', visits: 320, converted: 0 }],
    pages: [{ path: '/pricing/', pageviews: 100, rageClicks: 6, errors: 0 }, { path: '/', pageviews: 1000, rageClicks: 0, errors: 6 }],
    speed: { samples: 100, lcpMs: 3100 },
  };
  const texts = (s) => buildFacts([{ name: 'Example', countries: [], pages: [], ...s }]);

  it('adds what visitors did, with what works and what does not', () => {
    const facts = texts({ cur: { ...base, hasGa: false }, prev: base, tracking });
    const find = (part) => facts.find((f) => f.text.includes(part));
    expect(find('Missive tracking: visitors')).toMatchObject({ dir: 'good', text: expect.stringContaining('up 50.0% from 200') });
    expect(find('channel Organic Search')).toMatchObject({ dir: 'good', text: expect.stringContaining('32 of 200 visits') });
    expect(find('channel Paid Search').dir).toBe('chance');
    expect(find('/pricing/').text).toContain('6 bursts');
    expect(find('3.1 seconds')).toBeTruthy();
    expect(find('/contact/')).toBeUndefined();
  });

  it('does not compare tracking that started part-way through', () => {
    const facts = texts({ cur: { ...base, hasGa: false }, prev: base, tracking: { ...tracking, comparable: false } });
    expect(facts.find((f) => f.text.includes('tracking: visitors'))).toMatchObject({ dir: null, text: 'Example: Missive tracking: visitors 300' });
  });

  it('reads growth without SEO as a mixed result', () => {
    const f = texts({ cur: { ...base, sessions: 4259, organicSessions: 547 }, prev: { ...base, sessions: 2974, organicSessions: 773 } }).find((x) => x.dir === 'mixed');
    expect(f.text).toContain('12.8% of all sessions came from organic search, down from 26.0%');
  });

  it('only reports gaps that are unlikely to be chance', () => {
    expect(standouts([{ name: 'a', visits: 20, converted: 0 }, { name: 'b', visits: 20, converted: 4 }])).toMatchObject({ strong: null, weak: null });
    expect(problemPages(tracking)).toEqual([{ path: '/pricing/', rageClicks: 6, errors: 0 }]);
    expect(isContactPage('/contact-us/')).toBe(true);
    expect(isContactPage('/pricing/')).toBe(false);
  });
});

describe('Fact check', () => {
  const facts = [
    { id: 'F1', site: 'Example', dir: 'good', text: 'Example: total sessions 1,200, up 20.0% from 1,000' },
    { id: 'F2', site: 'Example', dir: 'bad', text: 'Example: Google clicks to the page /pricing/ went down from 60 to 40' },
    { id: 'F3', site: 'Other', dir: 'bad', text: 'Other: Google clicks for the search "back up tool" went down from 90 to 30' },
    { id: 'F4', site: 'Example', dir: 'flat', text: 'Example: conversions 50, about the same as the previous period (49)' },
  ];
  const check = (text, ids, kind) => problemWith({ text, facts: ids }, kind, facts);

  it('accepts sentences that match their facts', () => {
    expect(check('Sessions rose 20.0% to 1,200.', ['F1'], 'wins')).toBeNull();
    expect(check('Sessions rose to 1,200, but clicks to /pricing/ fell to 40.', ['F1', 'F2'], 'headline')).toBeNull();
    expect(check('Clicks for "back up tool" on Other fell to 30.', ['F3'], 'watch')).toBeNull();
    expect(check('Review the title of /pricing/ to increase its clicks.', ['F2'], 'actions')).toBeNull();
  });

  it.each([
    ['a number from another fact', 'Sessions rose to 40.', ['F1'], 'wins', '40'],
    ['the wrong direction', 'Sessions fell to 1,200.', ['F1'], 'headline', 'went down'],
    ['a flat number called a rise', 'Conversions grew to 50.', ['F4'], 'headline', 'went up'],
    ['bad news listed as good', 'Clicks to /pricing/ are at 40.', ['F2'], 'wins', 'no improvement'],
    ['a made-up cause', 'Sessions rose to 1,200 thanks to better content.', ['F1'], 'wins', 'cause'],
    ['a page that is not in its facts', 'Improve /contact/ next.', ['F2'], 'actions', '/contact'],
    ['a search that is not in its facts', 'Improve the page for "crm".', ['F3'], 'actions', 'crm'],
    ['the wrong website', 'Other had 1,200 sessions.', ['F1'], 'headline', 'another website'],
    ['no facts', 'Great week!', [], 'headline', 'does not cite'],
    ['facts that do not exist', 'Sessions rose.', ['F1', 'F99'], 'wins', 'does not cite'],
  ])('removes %s', (_, text, ids, kind, reason) => {
    expect(check(text, ids, kind)).toContain(reason);
  });

  it('survives a badly shaped answer', () => {
    expect(checkSummary({ headline: 'text', wins: 'x', watch: [null] }, facts)).toMatchObject({ headline: null, wins: [], watch: [], actions: [] });
  });
});
