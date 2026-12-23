// backend/tests/unit/blog-studio.test.js
import { describe, it, expect, jest, afterEach } from '@jest/globals';
import axios from 'axios';
import { articleGaps, articleWeaknesses, buildArticle, candidateQueries, checkOutlines, checkTopics, cleanLinks, costUsd, editOutline, sentencesToCheck, similarPages, topicKey } from '../../src/modules/blog/blogText.js';
import { blogService } from '../../src/modules/blog/blog.service.js';
import { GeminiService, geminiService } from '../../src/modules/ai/services/gemini.service.js';
import prisma from '../../src/config/database.js';

afterEach(() => jest.restoreAllMocks());
const row = (query, impressions, position, extra = {}) => ({ query, clicks: 1, impressions, posWeighted: impressions * position, source: 'Google', ...extra });

describe('Blog topics', () => {
  it('uses unbranded queries that rank low, and never adds Bing to Google', () => {
    const list = candidateQueries(
      [row('what is a softphone', 100, 12), row('what is a softphone', 100, 14), row('what is a softphone', 900, 9, { source: 'Bing' }), row('softphone', 500, 12), row('acme login page', 500, 12), row('best voip app', 400, 2), row('rare thing here', 1, 20)],
      { isBranded: (q) => q.includes('acme') }
    );
    expect(list).toEqual([{ id: 'Q1', query: 'what is a softphone', clicks: 2, impressions: 200, position: 13, source: 'Google' }]);
  });

  it('keeps only topics with a real query, without repeats', () => {
    const c = candidateQueries([row('what is a softphone', 200, 12), row('voip for call centers', 100, 12)]);
    const topics = checkTopics(
      [
        { title: 'Softphones explained', mainQuery: 'Q1', relatedQueries: ['Q2', 'Q9'], reason: 'Useful.' },
        { title: 'Same need again', mainQuery: 'Q1', relatedQueries: [] },
        { title: 'Made up', mainQuery: 'Q7', relatedQueries: [] },
        { title: 'Already suggested', mainQuery: 'Q2', relatedQueries: [] },
      ],
      c,
      new Set([topicKey('Already Suggested?')])
    );
    expect(topics).toHaveLength(1);
    expect(topics[0].keyword).toBe('what is a softphone');
    expect(topics[0].evidence.map((e) => e.query)).toEqual(['what is a softphone', 'voip for call centers']);
  });
});

it('points out existing pages about nearly the same thing', () => {
  const pages = ['/saas-marketing-cost/', '/saas/', '/seo-budget/'].map((path) => ({ path, url: `https://site.com${path}` }));
  expect(similarPages('saas marketing budgets', pages)).toEqual(['https://site.com/saas-marketing-cost/']);
});

describe('Blog outlines and text', () => {
  const pages = [{ id: 'P1', url: 'https://site.com/a', path: '/a' }];
  const full = () => ({
    name: 'A',
    title: 'T',
    angle: '',
    keyTakeaways: ['1', '2', '3'],
    sections: ['1', '2', '3', '4', '5', '6', '7'].map((heading) => ({ heading, points: ['x'], subheadings: ['Sub'] })),
    tables: [{ section: 1, title: 'Table 1', columns: ['A', 'B'] }, { section: 9, title: 'Table 2', columns: ['A', 'B'] }],
    visuals: [{ section: 2, kind: 'Diagram', title: 'Flow', shows: 'Three boxes' }],
    notes: [{ section: 2, text: 'Tip: careful.' }],
    ctas: [{ section: 2, title: 'Talk', text: 'Now.', button: 'Go', page: 'P1' }, { section: 3, title: 'End', text: 'Now.', button: 'Go', page: 'P9' }],
    faqs: ['Why?', 'How?', 'When?', 'Who?', 'Where?'],
    links: ['P1', 'P8'],
  });

  it('drops thin outlines and unknown pages', () => {
    const out = checkOutlines([full(), { ...full(), sections: full().sections.slice(0, 1) }], pages);
    expect(out).toHaveLength(1);
    expect(out[0].links).toEqual(['https://site.com/a']);
  });

  it('refuses an outline that lacks any required part', () => {
    const cut = { keyTakeaways: ['1'], tables: full().tables.slice(1), visuals: [], notes: [], ctas: full().ctas.slice(1), faqs: ['Why?'], sections: full().sections.map((s) => ({ ...s, subheadings: [] })) };
    for (const [key, value] of Object.entries(cut)) expect([key, checkOutlines([{ ...full(), [key]: value }], pages)]).toEqual([key, []]);
  });

  it('puts every part in its section, and buttons only on known pages', () => {
    const [o] = checkOutlines([full()], pages, 'https://site.com/');
    expect(o.sections.map((s) => s.extras.map((x) => x.id))).toEqual([['T1'], ['N1', 'V1', 'C1'], [], [], [], [], ['T2']]);
    expect(o.sections[1].extras[2].url).toBe('https://site.com/a');
    expect(o.finalCta).toMatchObject({ id: 'C2', url: 'https://site.com/' });
  });

  it('writes every planned part into the blog, and reports what the AI left out', () => {
    const [o] = checkOutlines([full()], pages, 'https://site.com/');
    const json = {
      introduction: ['As shown in Table T1, hi. Table T2 (T2) helps.'],
      keyTakeaways: ['One.', 'Two.', 'Three.'],
      sections: o.sections.map((s) => ({ heading: s.heading, blocks: ['### Sub', 'Text. [CTA C1]', '- Text again.', 'Visual V1: Flow. Boxes', '**[CTA C1]**: Talk. Now.', '| a | b |\n|---|---|\n| 1 | 2 |'] })),
      tables: [{ id: 'T1', rows: [['A', 'b'], ['a|b', 'c'], ['d']  , ['e', 'f', 'g'], ['h', 'i']] }, { id: 'T2', rows: [['1', '2'], ['3', '4']] }],
      notes: [],
      ctas: [{ id: 'C1', text: 'Talk. Better text.' }],
      faqs: ['x', 'y', 'z'].map((q) => ({ question: q, answer: 'A.' })),
      closing: ['Bye.'],
    };
    expect(articleGaps(json, o)).toEqual([]);
    const { article } = cleanLinks(buildArticle(json, o), ['https://site.com/a', 'https://site.com/'], 'site.com');
    expect(article).toMatch(/^As shown in the table below, hi\. The table below helps\.\n/);
    expect(article).toContain('## Key takeaways\n\n- One.');
    expect(article).toContain('**Table 1**\n\n| A | B |\n| --- | --- |\n| a / b | c |\n| e | f |\n| h | i |');
    expect(article.match(/\| 1 \| 2 \|/g)).toHaveLength(6); // planned table once, and the sections without one keep theirs
    expect(article).not.toMatch(/C1|V1|Text again/);
    expect(article).toContain('> [!NOTE] Careful.');
    expect(article).toContain('> [!VISUAL] Flow | Diagram: Three boxes');
    expect(article).toContain('> [!CTA] Talk | Better text. | [Go](https://site.com/a)');
    expect(article.endsWith('> [!CTA] End | Now. | [Go](https://site.com/)')).toBe(true);
    expect(articleWeaknesses(json, o)).toEqual([expect.stringContaining('only')]);
    const copied = json.sections.map((s) => ({ ...s, blocks: ['- x', '- X.', 'word '.repeat(500)] }));
    expect(articleWeaknesses({ ...json, sections: copied }, o)).toEqual([expect.stringContaining('copied')]);
    expect(articleWeaknesses({ ...json, sections: json.sections.map((s) => ({ ...s, blocks: ['word '.repeat(300)] })) }, o)).toEqual([]);
    expect(articleGaps({ ...json, tables: [], keyTakeaways: [] }, o)).toHaveLength(3);
  });

  it('saves an edited outline, but keeps button addresses and refuses an empty one', () => {
    const [o] = checkOutlines([full()], pages, 'https://site.com/');
    const [first, second] = o.sections;
    const next = editOutline(o, {
      ...o,
      title: ' New ',
      faqs: ['Only one?', ' '],
      sections: [{ ...second, heading: 'Moved', extras: [{ ...second.extras[2], button: 'Call', url: 'https://evil.com' }, second.extras[2], { id: 'X9', type: 'cta' }] }, { ...first, points: [] }, { heading: ' ' }],
      finalCta: null,
    });
    expect(next).toMatchObject({ title: 'New', faqs: ['Only one?'], finalCta: null, links: o.links });
    expect(next.sections.map((s) => [s.heading, s.extras.map((x) => x.id)])).toEqual([['Moved', ['C1']], ['1', ['T1']]]);
    expect(next.sections[0].extras[0]).toMatchObject({ button: 'Call', url: 'https://site.com/a' });
    expect(editOutline(o, { title: 'T', sections: [] })).toBeNull();
  });

  it('keeps links to known pages only, and removes images and HTML', () => {
    const { article, removed } = cleanLinks('See [us](https://www.site.com/a/) or [them](https://other.com) or [new](https://site.com/none). ![x](https://a.b/c.png)<script>hi</script> [bad](javascript:alert(1))', ['https://site.com/a'], 'site.com');
    expect(article).toContain('[us](https://www.site.com/a/)');
    expect(article).not.toMatch(/other\.com|none|png|<|javascript/);
    expect(removed).toBe(3);
  });

  it('lists sentences with figures that are not in the material', () => {
    const checks = sentencesToCheck('## Intro\nIt takes 3 steps. **About 74%** of teams agree. We serve 500 clients.\n1. Costs $9 a month.', 'We serve 500 clients');
    expect(checks).toEqual(['About 74% of teams agree.', 'Costs $9 a month.']);
    expect(sentencesToCheck('It pays back within six to nine months. Wait 3 weeks. Do one of two things. We have 5 years of work.', 'Top 9 tips, 6 people, 5 years')).toEqual(['It pays back within six to nine months.', 'Wait 3 weeks.']);
  });

  it('also finds figures written as words and quoted sources', () => {
    expect(sentencesToCheck('They spend forty-four percent on ads. They spend seven percent on tools. Research shows it works. Plan in five steps.', 'We spend 7% on tools')).toEqual(['They spend forty-four percent on ads.', 'Research shows it works.']);
  });

  it('makes the layout itself', () => {
    const md = buildArticle({ introduction: ['Hello.'], sections: [{ heading: '## One', blocks: ['Text.', '- a', '- b', 'More.'] }, { heading: 'Empty', blocks: [] }], faqs: [{ question: 'Why?', answer: 'Because.' }], closing: ['Call us.'], closingHeading: '' });
    expect(md).toBe('Hello.\n\n## One\n\nText.\n\n- a\n- b\n\nMore.\n\n## Frequently asked questions\n\n### Why?\n\nBecause.\n\n## Next step\n\nCall us.');
  });

  it('knows that the price changes in 2027, and does not guess unknown models', () => {
    expect(costUsd('gemini-3.8-flash', 1e6, 1e6, new Date('2026-12-22'))).toBeCloseTo(4.5);
    expect(costUsd('gemini-3.8-flash', 1e6, 1e6, new Date('2027-01-02'))).toBeCloseTo(9);
    expect(costUsd('something-else', 1e6, 1e6)).toBe(0);
  });
});

describe('Blog steps', () => {
  const post = { id: 'p1', status: 'outlined', title: 'T', keyword: 'k', outlines: JSON.stringify([{ title: 'T', angle: '', sections: ['A', 'B', 'C', 'D', 'E', 'F'].map((heading) => ({ heading, points: [], subheadings: [] })), faqs: [], links: [] }]), evidence: '[]' };
  const setup = (claimed = 1) => {
    jest.spyOn(geminiService, 'isConfigured').mockReturnValue(true);
    jest.spyOn(prisma.website, 'findFirst').mockResolvedValue({ id: 'w', name: 'Site', domain: 'site.com' });
    jest.spyOn(prisma.blogPost, 'findFirst').mockResolvedValue(post);
    jest.spyOn(blogService, 'siteMaterial').mockResolvedValue('We make phones.');
    return jest.spyOn(prisma.blogPost, 'updateMany').mockResolvedValue({ count: claimed });
  };

  it('a second click does not pay twice', async () => {
    setup(0);
    const ask = jest.spyOn(geminiService, 'generateJson');
    await expect(blogService.write('ws', 'w', 'p1', { outline: 0 })).rejects.toThrow('busy');
    expect(ask).not.toHaveBeenCalled();
  });

  it('deletes one outline, and refuses when the outline is not the one shown', async () => {
    const update = setup();
    const outlines = ['A', 'B', 'C'].map((title) => ({ title, sections: [] }));
    prisma.blogPost.findFirst.mockResolvedValue({ ...post, status: 'draft', article: 'x', chosenOutline: 2, outlines: JSON.stringify(outlines) });
    jest.spyOn(blogService, 'get').mockResolvedValue({});
    await expect(blogService.changeOutline('ws', 'w', 'p1', 0, { was: 'B', outline: null })).rejects.toThrow('just changed');
    await blogService.changeOutline('ws', 'w', 'p1', 0, { was: 'A', outline: null });
    const { data } = update.mock.calls.at(-1)[0];
    expect(JSON.parse(data.outlines).map((o) => o.title)).toEqual(['B', 'C']);
    expect(data).toMatchObject({ chosenOutline: 1, status: 'draft' });
  });

  it('goes back to a topic when its last outline is deleted', async () => {
    const update = setup();
    jest.spyOn(blogService, 'get').mockResolvedValue({});
    await blogService.changeOutline('ws', 'w', 'p1', 0, { was: 'T', outline: null });
    expect(update.mock.calls.at(-1)[0].data.status).toBe('topic');
  });

  it('never deletes a blog the AI is working on', async () => {
    setup();
    const del = jest.spyOn(prisma.blogPost, 'deleteMany').mockResolvedValue({ count: 0 });
    await expect(blogService.remove('ws', 'w', 'p1')).rejects.toThrow('Wait');
    expect(del.mock.calls[0][0].where).toMatchObject({ id: 'p1', workspaceId: 'ws', websiteId: 'w', status: { notIn: ['outlining', 'writing'] } });
  });

  it('saves the draft only for its own job', async () => {
    const update = setup();
    jest.spyOn(geminiService, 'generateJson').mockResolvedValue({ json: { sections: Array(4).fill({ heading: 'H', blocks: ['word '.repeat(500)] }), metaTitle: 'M', metaDescription: 'D', slug: 'My Slug!' }, model: 'gemini-3.8-flash', inputTokens: 10, outputTokens: 5 });
    await blogService.write('ws', 'w', 'p1', { outline: 0 });
    await blogService.lastJob;
    const saved = update.mock.calls.at(-1)[0];
    expect(saved.where.jobToken).toBe(update.mock.calls[0][0].data.jobToken);
    expect(saved.data).toMatchObject({ status: 'draft', slug: 'my-slug' });
  });

  it('writes the blog in parts that see the text so far, and adds up the cost', async () => {
    const update = setup();
    const ask = jest.spyOn(geminiService, 'generateJson').mockImplementation(async ({ input }) => ({
      json: input.includes('Write these')
        ? { sections: ['A', 'B', 'C', 'D', 'E', 'F'].slice(...(input.includes('Nothing yet') ? [0, 3] : [3, 6])).map((h) => ({ heading: 'Other', blocks: [`Body${h} ${'word '.repeat(320)}`] })) }
        : { introduction: ['Hello.'], metaTitle: 'M', metaDescription: 'D', slug: 's' },
      model: 'gemini-3.8-flash',
      inputTokens: 10,
      outputTokens: 5,
    }));
    await blogService.write('ws', 'w', 'p1', { outline: 0 });
    await blogService.lastJob;
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls[1][0].input).toContain('BodyC');
    const { data } = update.mock.calls.at(-1)[0];
    expect(data.article.match(/^## \w|Body\w/gm)).toEqual(['## A', 'BodyA', '## B', 'BodyB', '## C', 'BodyC', '## D', 'BodyD', '## E', 'BodyE', '## F', 'BodyF']);
    expect(data).toMatchObject({ status: 'draft', inputTokens: { increment: 30 }, outputTokens: { increment: 15 } });
  });

  it('stops paying when a newer job took over', async () => {
    const update = setup();
    update.mockResolvedValueOnce({ count: 1 }).mockResolvedValue({ count: 0 });
    const ask = jest.spyOn(geminiService, 'generateJson').mockResolvedValue({ json: { sections: Array(4).fill({ heading: 'H', blocks: ['word '.repeat(320)] }) }, model: 'm', inputTokens: 1, outputTokens: 1 });
    await blogService.write('ws', 'w', 'p1', { outline: 0 });
    await blogService.lastJob;
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks once more when parts are missing, and counts both answers', async () => {
    const ask = jest.spyOn(blogService, 'ask').mockResolvedValueOnce({ json: { n: 1 }, inputTokens: 1, outputTokens: 2 }).mockResolvedValueOnce({ json: { n: 2 }, inputTokens: 3, outputTokens: 4 });
    const { res, missing } = await blogService.askComplete({ input: 'x' }, (a) => (a.n === 1 ? ['a table'] : []));
    expect(ask.mock.calls[1][0].input).toContain('It lacked: a table');
    expect(missing).toEqual([]);
    expect(res).toMatchObject({ json: { n: 2 }, inputTokens: 4, outputTokens: 6 });
  });

  it('keeps the first answer when asking again fails', async () => {
    jest.spyOn(blogService, 'ask').mockResolvedValueOnce({ json: { n: 1 } }).mockRejectedValueOnce(new Error('Gemini (HTTP 503): busy'));
    expect(await blogService.askComplete({ input: 'x' }, () => ['depth'])).toEqual({ res: { json: { n: 1 } }, missing: ['depth'] });
  });

  it('does not ask a model again after its limit for today is reached', async () => {
    const ask = jest.spyOn(geminiService, 'generateJson').mockRejectedValue(new Error('Gemini (HTTP 429): limit: 20 requests per day'));
    await expect(blogService.ask({ input: 'x' }, [1, 1])).rejects.toThrow('per day');
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it('uses the backup models when the main one stays overloaded', async () => {
    const busy = new Error('Gemini (HTTP 503): high demand');
    const ask = jest.spyOn(geminiService, 'generateJson').mockRejectedValueOnce(busy).mockRejectedValueOnce(new Error('Gemini (HTTP 429): limit')).mockRejectedValueOnce(new Error('Gemini: timeout of 120000ms exceeded')).mockResolvedValue({ json: {} });
    await blogService.ask({ input: 'x' }, [1]);
    expect(ask.mock.calls.map((c) => c[0].model)).toEqual(['gemini-3.8-flash', 'gemini-3.6-flash', geminiService.model, 'gemini-3.8-flash']);
  });

  it('goes back to the previous step when the AI fails', async () => {
    const update = setup();
    jest.spyOn(geminiService, 'generateJson').mockRejectedValue(new Error('Gemini (HTTP 429): quota'));
    jest.spyOn(blogService, 'ask').mockRejectedValue(new Error('Gemini (HTTP 429): quota'));
    await blogService.write('ws', 'w', 'p1', { outline: 0 });
    await blogService.lastJob;
    expect(update.mock.calls.at(-1)[0].data).toMatchObject({ status: 'outlined', error: expect.stringContaining('usage limit') });
  });
});

it('Google check returns the text, sources and search suggestions', async () => {
  const post = jest.spyOn(axios, 'post').mockResolvedValue({
    data: {
      status: 'completed',
      steps: [
        { type: 'google_search_result', result: [{ search_suggestions: '<div>chips</div>' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'Answer', annotations: [{ type: 'url_citation', url: 'https://a.com/x', title: 'a.com' }, { type: 'url_citation', url: 'javascript:1' }] }] },
      ],
    },
  });
  const res = await new GeminiService({ keys: ['k'] }).searchGoogle({ input: 'q', model: 'm' });
  expect(res).toMatchObject({ text: 'Answer', sources: [{ url: 'https://a.com/x', title: 'a.com' }], suggestions: ['<div>chips</div>'], model: 'm' });
  expect(post.mock.calls[0][1].tools).toEqual([{ type: 'google_search' }]);
});
