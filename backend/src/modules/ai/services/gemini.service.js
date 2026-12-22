// backend/src/modules/ai/services/gemini.service.js
// Google Gemini client, used for the AI summary in client emails.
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
  async generateJson({ system, input, schema, thinking = 'low', timeout = 20000 }) {
    if (!this.isConfigured()) throw new Error('Gemini API key is not set');
    let lastError;
    for (const [i, key] of this.keys.entries()) {
      try {
        const ask = () => this.request(key, { system, input, schema, thinking, timeout });
        return await ask().catch(async (err) => {
          if (!(err.response?.status >= 500)) throw err;
          await new Promise((r) => setTimeout(r, this.busyWaitMs));
          return ask();
        });
      } catch (err) {
        // Never log the axios error itself: it contains the API key header
        const status = err.response?.status;
        const body = [err.response?.data].flat()[0]; // Google sends errors as a list or an object
        const reason = body?.error?.message || err.message;
        lastError = new Error(`Gemini${status ? ` (HTTP ${status})` : ''}: ${String(reason).slice(0, 300).replaceAll(key, '***')}`);
        logger.warn(`[Gemini] key ${i + 1} of ${this.keys.length} failed: ${lastError.message}`);
      }
    }
    throw lastError;
  }

  async request(key, { system, input, schema, thinking, timeout }) {
    const { data } = await axios.post(
      URL,
      {
        model: this.model,
        system_instruction: system,
        input,
        store: false, // don't keep client data in Google's interaction history
        response_format: { type: 'text', mime_type: 'application/json', schema },
        generation_config: { thinking_level: thinking, max_output_tokens: 8192 },
      },
      { timeout, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, 'Api-Revision': API_REVISION } }
    );
    if (data?.status !== 'completed') throw new Error(`the answer was not completed (status: ${data?.status || 'unknown'})`);
    const text = (data.steps || [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => s.content || [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('');
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('the answer was not valid JSON');
    }
    const usage = data.usage || {};
    return {
      json,
      model: data.model || this.model,
      inputTokens: usage.total_input_tokens || 0,
      outputTokens: (usage.total_output_tokens || 0) + (usage.total_thought_tokens || 0),
    };
  }
}

export const geminiService = new GeminiService();
