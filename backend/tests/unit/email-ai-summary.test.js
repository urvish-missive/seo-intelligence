// backend/tests/unit/email-ai-summary.test.js
// AI summary in client emails: Gemini first (key 1, then key 2), Ollama as backup.
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import axios from 'axios';
import { GeminiService, geminiService } from '../../src/modules/ai/services/gemini.service.js';
import { ollamaService } from '../../src/modules/ai/services/ollama.service.js';
import { aiChatService } from '../../src/modules/ai/services/ai-chat.service.js';
import { aiSummary } from '../../src/modules/notifications/notification.service.js';
import logger from '../../src/utils/logger.js';

const good = { headline: 'Sessions grew to 120.', wins: ['Sessions rose to 120.'], watch: [], actions: ['Keep going.'] };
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
    jest.spyOn(geminiService, 'generateJson').mockResolvedValue({ json: { ...good, wins: [...good.wins, 'Revenue hit 98765.'] } });
    const out = await run();
    expect(out).toMatchObject({ source: 'ai', headline: good.headline, wins: good.wins });
    expect(ollama).not.toHaveBeenCalled();
  });

  it('falls back to Ollama when Gemini fails or its answer fails the fact check', async () => {
    const gemini = jest.spyOn(geminiService, 'generateJson').mockRejectedValueOnce(new Error('down'));
    expect((await run()).source).toBe('ai');
    gemini.mockResolvedValueOnce({ json: { ...good, headline: 'Up 98765.' } });
    expect((await run()).headline).toBe(good.headline);
    expect(ollama).toHaveBeenCalledTimes(2);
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
