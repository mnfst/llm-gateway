import {
  CLASSIFIER_SYSTEM_PROMPT,
  buildClassifierRequest,
  buildPlainClassifierRequest,
  scoreFromChatCompletion,
} from '../workflow-classifier';

const logprobs = (...entries: [unknown, unknown][]) => ({
  choices: [
    {
      logprobs: {
        content: [{ top_logprobs: entries.map(([token, logprob]) => ({ token, logprob })) }],
      },
    },
  ],
});
const answer = (content: unknown) => ({ choices: [{ message: { content } }] });

describe('classifier requests', () => {
  it('asks for one token with its log-probabilities', () => {
    expect(buildClassifierRequest('m', 'Be strict.', 'Is it?', 'hello')).toEqual({
      model: 'm',
      messages: [
        { role: 'system', content: CLASSIFIER_SYSTEM_PROMPT },
        {
          role: 'user',
          content: '<Instruct>: Be strict.\n\n<Query>: Is it?\n\n<Document>: hello',
        },
      ],
      max_tokens: 1,
      temperature: 0,
      logprobs: true,
      top_logprobs: 20,
      stream: false,
    });
  });

  it('asks the same question without log-probabilities in the plain form', () => {
    const plain = buildPlainClassifierRequest('m', 'i', 'q', 'd');
    expect(plain.messages).toEqual(buildClassifierRequest('m', 'i', 'q', 'd').messages);
    expect(plain).not.toHaveProperty('logprobs');
    expect(plain).not.toHaveProperty('top_logprobs');
    expect(plain.max_tokens).toBeGreaterThan(1);
  });
});

describe('scoreFromChatCompletion', () => {
  it('computes a softmax over the best yes and no candidates', () => {
    const json = logprobs(['Yes', Math.log(0.6)], [' yes', Math.log(0.1)], ['no', Math.log(0.2)]);
    expect(scoreFromChatCompletion(json)).toBeCloseTo(0.75);
  });

  it('assumes a low probability for the answer that is missing', () => {
    expect(scoreFromChatCompletion(logprobs(['yes', 0]))).toBeGreaterThan(0.999);
    expect(scoreFromChatCompletion(logprobs(['no', 0], ['maybe', -1]))).toBeLessThan(0.001);
  });

  it('reads the text when the candidates hold no answer', () => {
    const json = logprobs(['maybe', 0], [3, 0], ['yes', 'x']);
    const choice = { ...json.choices[0], message: { content: 'Yes.' } };
    expect(scoreFromChatCompletion({ choices: [choice] })).toBe(1);
  });

  it.each([
    ['Yes, it does', 1],
    ['"yes"', 1],
    [' NO.', 0],
    ['**Yes**', 1],
    ['No \u2014 nothing about it', 0],
  ])('reads the text answer %j as %d', (content, score) => {
    expect(scoreFromChatCompletion(answer(content))).toBe(score);
  });

  it.each([
    [null],
    ['text'],
    [{}],
    [{ choices: [] }],
    [{ choices: [null] }],
    [answer('perhaps')],
    [answer(null)],
    [{ choices: [{ logprobs: { content: [] } }] }],
  ])('throws "unreadable" on %j', (json) => {
    expect(() => scoreFromChatCompletion(json)).toThrow('unreadable');
  });

  it.each([
    'Not sure, it depends',
    'Nobody knows',
    'Yesterday',
    'yes/no',
    'Yes and no',
    'No idea.',
  ])('does not take %j for a yes or a no', (content) => {
    expect(() => scoreFromChatCompletion(answer(content))).toThrow('unreadable');
  });
});
