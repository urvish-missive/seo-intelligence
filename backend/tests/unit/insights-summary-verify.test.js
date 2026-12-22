// backend/tests/unit/insights-summary-verify.test.js
import { insightsSummaryService } from '../../src/modules/analytics/insightsSummary.service.js';

describe('AI summary fact check', () => {
  const facts = [{ id: 'F1', area: 'Trend', text: 'Users fell to 4,048 in Nov 2026.' }];

  it('ignores points that are only a data reference', () => {
    const { summary, check } = insightsSummaryService.verify(
      { headline: '[F1]', highlights: ['[F1]', 'F1'], concerns: ['Users fell to 4,048 in Nov 2026. [F1]'], actions: ['(F1).'] },
      facts
    );
    expect(summary).toEqual({ headline: null, highlights: [], concerns: [{ text: 'Users fell to 4,048 in Nov 2026.', facts: ['F1'] }], actions: [] });
    expect(check.kept).toBe(1);
  });
});
