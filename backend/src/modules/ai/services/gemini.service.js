// backend/src/modules/ai/services/gemini.service.js
// Google Gemini client, used for the AI summary in client emails and for Blog Studio.
// Off until GEMINI_API_KEY (and/or GEMINI_API_KEY_2) is set in the environment.
// A busy Gemini (HTTP 5xx) is tried once more after a moment; if a key still fails,
// the next key is tried.

import axios from 'axios';
import { env } from '../../../config/environment.js';
import logger from '../../../utils/logger.js';

const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';

export class GeminiService {
  constructor({ keys, model, busyWaitMs = 1500 } = {}) {
    this.busyWaitMs = busyWaitMs;
    this.keys = [...new Set((keys || [env.GEMINI_API_KEY, env.GEMINI_API_KEY_2]).filter(Boolean))];
    this.model = model || env.GEMINI_MODEL;
  }

  isConfigured() {
    return this.keys.length > 0;
  }

  /**
   * Ask for a JSON answer that follows `schema`.
   * @returns {Promise<{ json: object, model: string, inputTokens: number, outputTokens: number }>}
   */
  async generateJson({ system, input, schema, thinking = 'low', timeout = 20000, model, maxOutputTokens = 8192 }) {
    const { data, text } = await this.ask({
      body: {
        model: model || this.model,
        system_instruction: system,
        input,
        store: false, // don't keep client data in Google's interaction history
        response_format: { type: 'text', mime_type: 'application/json', schema },
        generation_config: { thinking_level: thinking, max_output_tokens: maxOutputTokens },
      },
      timeout,
      read: (answer) => {
        try {
          return JSON.parse(answer);
        } catch {
          throw new Error('the answer was not valid JSON');
        }
      },
    });
    return { json: text, ...this.usage(data, model) };
  }

  /**
   * Ask a question that Gemini answers with Google Search (needs a paid key).
   * `suggestions` is Google's own HTML, which its terms require showing with the answer.
   */
  async searchGoogle({ input, timeout = 60000, model }) {
    const { data, text } = await this.ask({
      body: {
        model: model || this.model,
        input,
        store: false,
        tools: [{ type: 'google_search' }],
        generation_config: { thinking_level: 'low', max_output_tokens: 8192 },
      },
      timeout,
    });
    const steps = data.steps || [];
    const sources = new Map();
    for (const a of steps.filter((s) => s.type === 'model_output').flatMap((s) => s.content || []).flatMap((c) => c.annotations || [])) {
      if (a.type === 'url_citation' && /^https?:\/\//i.test(a.url || '')) sources.set(a.url, { url: a.url, title: a.title || a.url });
    }
    const suggestions = steps
      .filter((s) => s.type === 'google_search_result')
      .flatMap((s) => [s.result].flat())
      .map((r) => r?.search_suggestions)
      .filter(Boolean);
    return { text, sources: [...sources.values()], suggestions, ...this.usage(data, model) };
  }

  usage(data, model) {
    const usage = data.usage || {};
    return {
      model: data.model || model || this.model,
      inputTokens: usage.total_input_tokens || 0,
      outputTokens: (usage.total_output_tokens || 0) + (usage.total_thought_tokens || 0),
    };
  }

  /** Send a request, trying each key in turn. */
  async ask({ body, timeout, read = (text) => text }) {
    if (!this.isConfigured()) throw new Error('Gemini API key is not set');
    let lastError;
    for (const [i, key] of this.keys.entries()) {
      try {
        const ask = () => this.request(key, { body, timeout, read });
        return await ask().catch(async (err) => {
          if (!(err.response?.status >= 500)) throw err;
          await new Promise((r) => setTimeout(r, this.busyWaitMs));
          return ask();
        });
      } catch (err) {
        // Never log the axios error itself: it contains the API key header
        const status = err.response?.status;
        const answer = [err.response?.data].flat()[0]; // Google sends errors as a list or an object
        const reason = answer?.error?.message || err.message;
        lastError = new Error(`Gemini${status ? ` (HTTP ${status})` : ''}: ${String(reason).slice(0, 300).replaceAll(key, '***')}`);
        logger.warn(`[Gemini] key ${i + 1} of ${this.keys.length} failed: ${lastError.message}`);
      }
    }
    throw lastError;
  }

  async request(key, { body, timeout, read }) {
    const { data } = await axios.post(
      URL,
      body,
      { timeout, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': API_REVISION } }
    );
    if (data?.status !== 'completed') throw new Error(`the answer was not completed (status: ${data?.status || 'unknown'})`);
    const text = (data.steps || [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('');
    return { data, text: read(text) };
  }
}

export const geminiService = new GeminiService();
