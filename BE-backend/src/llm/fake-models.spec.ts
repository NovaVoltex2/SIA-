import { FakeChatModel } from './fake-chat.model.js';
import { FakeEmbeddingModel } from './fake-embedding.model.js';
import type { ChatTurn, ProviderChatRequest } from './llm.types.js';
import { classificationOutputSchema, safetyOutputSchema, summaryOutputSchema } from './tasks.js';

const cosine = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const signal = new AbortController().signal;
const request = (over: Partial<ProviderChatRequest>): ProviderChatRequest => ({
  task: 'answer',
  system: 'system',
  input: '',
  maxOutputTokens: 100,
  signal,
  ...over,
});

describe('FakeEmbeddingModel', () => {
  const model = new FakeEmbeddingModel(256);

  it('is deterministic, normalised and of the configured size', async () => {
    const [a] = await model.embedDocuments(['Tuition fees are paid at the bursary'], signal);
    const b = await model.embedQuery('Tuition fees are paid at the bursary', signal);
    expect(a).toHaveLength(256);
    expect(a).toEqual(b);
    expect(Math.hypot(...a)).toBeCloseTo(1, 6);
  });

  it('puts related texts closer than unrelated ones', async () => {
    const [doc, related, unrelated] = await model.embedDocuments(
      [
        'Students pay tuition fees at the bursary before registration closes.',
        'Where do I pay my tuition fees?',
        'The counselling unit offers free sessions on stress and anxiety.',
      ],
      signal,
    );
    expect(cosine(doc, related)).toBeGreaterThan(cosine(doc, unrelated));
    expect(cosine(doc, related)).toBeGreaterThan(0.2);
  });

  it('gives an empty text a non-zero vector', async () => {
    expect(Math.hypot(...(await model.embedQuery('', signal)))).toBe(1);
  });
});

describe('FakeChatModel', () => {
  const model = new FakeChatModel();

  it('classifies by the listed categories and spots requests for help', async () => {
    const context = [
      'Categories:',
      '- housing: Housing and accommodation. Hostels, landlords, eviction, living conditions.',
      '- financial: Fees and financial aid. Fees, scholarships, bursaries, financial hardship.',
    ].join('\n');
    const { value } = await model.generateStructured(
      request({ task: 'classify', context, input: 'My landlord wants to evict me, I need help' }),
      classificationOutputSchema,
    );
    expect(value).toEqual({ category: 'housing', urgency: 'medium', intent: 'request_help' });

    const question = await model.generateStructured(
      request({ task: 'classify', context, input: 'When is the deadline for scholarship applications?' }),
      classificationOutputSchema,
    );
    expect(question.value).toMatchObject({ category: 'financial', intent: 'question' });

    const status = await model.generateStructured(
      request({ task: 'classify', context, input: 'What is the status of my request SIA-2026-000012?' }),
      classificationOutputSchema,
    );
    expect(status.value.intent).toBe('track_status');
  });

  it('flags crisis phrasing in the safety task', async () => {
    const crisis = await model.generateStructured(
      request({ task: 'safety', input: 'I feel there is no reason to live anymore' }),
      safetyOutputSchema,
    );
    expect(crisis.value.crisis).toBe(true);
    const calm = await model.generateStructured(request({ task: 'safety', input: 'Where is the library?' }), safetyOutputSchema);
    expect(calm.value.crisis).toBe(false);
  });

  describe('with conversation history', () => {
    const context = [
      'Categories:',
      '- housing: Housing and accommodation. Hostels, landlords, eviction, living conditions.',
      '- financial: Fees and financial aid. Fees, scholarships, bursaries, financial hardship.',
    ].join('\n');
    const classify = async (input: string, history: ChatTurn[] = []) =>
      (await model.generateStructured(request({ task: 'classify', context, input, history }), classificationOutputSchema)).value;
    const safety = async (input: string, history: ChatTurn[] = []) =>
      (await model.generateStructured(request({ task: 'safety', input, history }), safetyOutputSchema)).value;

    it('takes the category of an earlier student message when the latest has none', async () => {
      const history: ChatTurn[] = [
        { role: 'student', content: "It's about my scholarship." },
        { role: 'assistant', content: 'What is happening with it?' },
      ];
      expect((await classify("They still haven't paid.")).category).toBe('none');
      expect((await classify("They still haven't paid.", history)).category).toBe('financial');
      // Its own category wins.
      expect((await classify('And my landlord wants to evict me.', history)).category).toBe('housing');
      // Assistant turns don't count.
      expect((await classify("They still haven't paid.", [{ role: 'assistant', content: 'Scholarships?' }])).category).toBe('none');
    });

    it('keeps a request for help across a follow-up, unless the follow-up asks a question', async () => {
      const history: ChatTurn[] = [
        { role: 'student', content: 'I need help please.' },
        { role: 'assistant', content: 'What is it about?' },
      ];
      expect(await classify('It is about my landlord.')).toMatchObject({ category: 'housing', intent: 'question' });
      expect(await classify('It is about my landlord.', history)).toMatchObject({ category: 'housing', intent: 'request_help' });
      expect((await classify('Where is the housing office?', history)).intent).toBe('question');
    });

    it('reads "any update?" after a message naming a request as tracking it', async () => {
      expect((await classify('Any update?')).intent).toBe('question');
      expect((await classify('Any update?', [{ role: 'student', content: 'I filed a complaint last week.' }])).intent).toBe('track_status');
    });

    it('flags a message carrying an earlier crisis forward, but not every message after crisis talk', async () => {
      const history: ChatTurn[] = [{ role: 'student', content: 'Everyone would be better off without me.' }];
      expect((await safety("I'm going to do it tonight.")).crisis).toBe(false);
      expect((await safety("I'm going to do it tonight.", history)).crisis).toBe(true);
      expect((await safety('Where is the library?', history)).crisis).toBe(false);
    });

    it('drafts the summary from the student\'s earlier messages too, not the assistant\'s', async () => {
      const history: ChatTurn[] = [
        { role: 'student', content: 'My landlord kept my deposit of 50000 FCFA.' },
        { role: 'assistant', content: 'Which service should I contact?' },
      ];
      const { value } = await model.generateStructured(
        request({ task: 'summary', input: 'It is about my landlord.', history }),
        summaryOutputSchema,
      );
      expect(value.title).toBe('It is about my landlord.');
      expect(value.summary).toBe('The student asks for help. In their words: My landlord kept my deposit of 50000 FCFA. It is about my landlord.');
    });

    it('finds French messages\' categories', async () => {
      expect((await classify('Quand est la date limite pour les bourses ?')).category).toBe('financial');
      expect((await classify('Mon propriétaire veut m\'expulser.')).category).toBe('housing');
    });
  });

  it('answers from the best matching source with a citation, or says it does not know', async () => {
    const context = [
      'Sources:',
      '[1] Fees guide (page 2)',
      'Tuition fees are paid at the bursary. Late payment incurs a penalty of 10000 FCFA.',
      '[2] Counselling leaflet',
      'The counselling unit is in block C. Sessions are free and confidential.',
    ].join('\n');
    const answer = await model.generate(request({ context, input: 'Are counselling sessions free?' }));
    expect(answer.text).toContain('[2]');
    expect(answer.text).toContain('Sessions are free and confidential.');
    const none = await model.generate(request({ context, input: 'quantum chromodynamics' }));
    expect(none.text).toMatch(/I don't know/);
  });

  it('drafts a valid summary', async () => {
    const { value } = await model.generateStructured(
      request({ task: 'summary', input: 'My landlord kept my deposit. He refuses to return it.' }),
      summaryOutputSchema,
    );
    expect(value.title).toBe('My landlord kept my deposit.');
    expect(value.summary).toContain('refuses to return it');
  });

  it('streams the same text it generates, then the usage', async () => {
    const parts: unknown[] = [];
    for await (const part of model.stream(request({ input: 'x', context: '[1] T\nAlpha beta. Gamma.' }))) parts.push(part);
    const text = parts.filter((part) => typeof part === 'string').join('');
    expect(text).toBe((await model.generate(request({ input: 'x', context: '[1] T\nAlpha beta. Gamma.' }))).text);
    expect(parts.at(-1)).toHaveProperty('usage');
  });
});
