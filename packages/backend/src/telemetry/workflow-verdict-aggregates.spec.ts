import {
  GUARD_SAW_FILES,
  REVIEWS_SQL,
  STOPPED_FOR_FILES,
  VERDICTS_SQL,
  reviewFields,
  verdictFields,
  type VerdictRow,
} from './workflow-verdict-aggregates';

const guard = (service: string | null, verdict: string, count: number): VerdictRow => ({
  type: 'guard',
  service,
  model: null,
  verdict,
  count: String(count),
});

const decision = (
  service: string | null,
  model: string | null,
  verdict: string,
  count: number,
): VerdictRow => ({ type: 'decision', service, model, verdict, count: String(count) });

describe('verdictFields', () => {
  it('counts what each guardrail and each decision model answered', () => {
    const fields = verdictFields([
      guard('presidio', 'flagged', 40),
      guard('presidio', 'clean', 260),
      guard('lakera_guard', 'clean', 12),
      decision('vercel_ai_gateway', 'typesafe-ai/jev', 'yes', 9),
      decision('vercel_ai_gateway', 'typesafe-ai/jev', 'no', 30),
      decision('vercel_ai_gateway', 'typesafe-ai/jev', 'unsure', 1),
      decision('typesafe_jev', 'jev-latest', 'option', 20),
    ]);

    expect(fields).toEqual({
      workflow_step_verdicts: {
        'presidio:flagged': 40,
        'presidio:clean': 260,
        'lakera_guard:clean': 12,
        'vercel_ai_gateway:yes': 9,
        'vercel_ai_gateway:no': 30,
        'vercel_ai_gateway:unsure': 1,
        'typesafe_jev:option': 20,
      },
      workflow_decision_verdicts_by_model: {
        'typesafe-ai:jev:yes': 9,
        'typesafe-ai:jev:no': 30,
        'typesafe-ai:jev:unsure': 1,
        'jev-latest:option': 20,
      },
    });
  });

  // Good test: a private model id, a service the catalogue does not name and the
  // name of an option are all things a person typed. None may leave the install.
  it('names only the services and the models of the catalogue, and no verdict out of its list', () => {
    const fields = verdictFields([
      guard('https://guard.internal.example', 'flagged', 2),
      guard('renamed_since', 'flagged', 3),
      decision('compatible_decisions', 'acme/support-router-ft-2', 'yes', 4),
      decision('compatible_decisions', 'my-private-model', 'yes', 1),
      decision('compatible_decisions', null, 'no', 6),
      decision('vercel_ai_gateway', 'typesafe-ai/jev', 'legal_department', 7),
      // A verdict of the other kind of step is not one of this kind.
      guard('presidio', 'yes', 8),
      decision('vercel_ai_gateway', 'typesafe-ai/jev', 'flagged', 9),
    ]);

    expect(fields).toEqual({
      workflow_step_verdicts: {
        'other:flagged': 5,
        'compatible_decisions:yes': 5,
        'compatible_decisions:no': 6,
      },
      workflow_decision_verdicts_by_model: { 'other:yes': 5, 'unknown:no': 6 },
    });
    expect(JSON.stringify(fields)).not.toMatch(/acme|private|internal|legal/);
  });

  it('answers empty maps without a step', () => {
    expect(verdictFields([])).toEqual({
      workflow_step_verdicts: {},
      workflow_decision_verdicts_by_model: {},
    });
  });
});

describe('reviewFields', () => {
  it('counts the reviews of the window by status, and those waiting now apart', () => {
    expect(
      reviewFields([
        { bucket: 'pending', waiting: false, count: '3' },
        { bucket: 'approved', waiting: false, count: '5' },
        { bucket: 'rejected', waiting: false, count: '1' },
        { bucket: 'expired', waiting: false, count: '2' },
        { bucket: 'made-up', waiting: false, count: '4' },
        { bucket: null, waiting: true, count: '17' },
      ]),
    ).toEqual({
      workflow_reviews_24h: { pending: 3, approved: 5, rejected: 1, expired: 2, other: 4 },
      workflow_reviews_pending: 17,
    });
  });

  it('answers zero without a review', () => {
    expect(reviewFields([])).toEqual({ workflow_reviews_24h: {}, workflow_reviews_pending: 0 });
    expect(reviewFields([{ bucket: null, waiting: true, count: '0' }])).toEqual({
      workflow_reviews_24h: {},
      workflow_reviews_pending: 0,
    });
  });
});

describe('what the queries read', () => {
  // Good test: a failed decision is traced with the verdict `unsure`, and a skipped
  // one too. Counted, they would read as a model that cannot make up its mind.
  it('leaves the steps that failed or were skipped out of the verdicts', () => {
    expect(VERDICTS_SQL).toContain(`s->'detail'->'failed' IS NULL`);
    expect(VERDICTS_SQL).toContain(`s->'detail'->'skipped' IS NULL`);
  });

  // Good test: the verdict of a choice is the name of an option, typed by a person.
  it('never selects the verdict of a choice as it is', () => {
    expect(VERDICTS_SQL).toContain(`s->'detail'->>'kind' IS DISTINCT FROM 'choice'`);
    expect(VERDICTS_SQL).toContain(`ELSE 'option'`);
    expect(VERDICTS_SQL).not.toMatch(/SELECT[^;]*s->'detail'->>'verdict' AS/);
  });

  // Good test: a guardrail that cannot be reached also stops a request, files or not.
  it('counts a run as stopped for its files only when the guardrail was not called', () => {
    expect(GUARD_SAW_FILES).toContain(`s->>'type' = 'guard'`);
    expect(STOPPED_FOR_FILES).toContain(`s->'detail'->>'blocked' = 'true'`);
    expect(STOPPED_FOR_FILES).toContain(`s->'detail'->'flagged' IS NULL`);
    expect(STOPPED_FOR_FILES).toContain(`s->'detail'->'failed' IS NULL`);
  });

  it('counts the answers waiting now whenever they were held', () => {
    const [inWindow, waiting] = REVIEWS_SQL.split('UNION ALL');
    expect(inWindow).toContain('GROUP BY wv.status');
    expect(waiting).toContain(`WHERE wv.status = 'pending'`);
    expect(waiting).not.toContain('created_at');
  });
});
