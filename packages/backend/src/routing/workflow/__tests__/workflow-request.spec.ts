import type { WorkflowTraceStep } from 'manifest-shared';
import { workflowHeaders, workflowMetadata, workflowPathHeader } from '../workflow-request';

describe('workflowHeaders', () => {
  it('lower-cases names and keeps single text values only', () => {
    expect(workflowHeaders({ 'X-Team': 'a', 'set-cookie': ['b'], other: undefined })).toEqual({
      'x-team': 'a',
    });
    expect(workflowHeaders(undefined)).toEqual({});
  });
});

describe('workflowMetadata', () => {
  it('reads prefixed headers, and lets the body win on the same key', () => {
    const headers = {
      'x-manifest-metadata-private': 'false',
      'x-manifest-metadata-team': ' a ',
      'x-manifest-metadata-': 'no key',
      'x-other': 'z',
    };
    expect(workflowMetadata({ metadata: { ' Private ': ' true ' } }, headers)).toEqual({
      private: 'true',
      team: 'a',
    });
  });

  it('ignores empty and non-text entries', () => {
    expect(workflowMetadata({ metadata: { a: 1, b: '  ', c: null } }, {})).toEqual({});
  });

  it.each([[undefined], [{}], [{ metadata: ['a'] }], [{ metadata: 'a' }]])(
    'reads no metadata from the body %j',
    (body) => {
      expect(workflowMetadata(body, {})).toEqual({});
    },
  );
});

describe('workflowPathHeader', () => {
  const step = (over: Partial<WorkflowTraceStep>): WorkflowTraceStep => ({
    nodeId: 'n',
    type: 'start',
    label: '',
    phase: 'request',
    output: 'next',
    durationMs: 0,
    detail: {},
    ...over,
  });

  it('lists the request steps, with the branch of those that branch', () => {
    const steps = [
      step({ nodeId: 'request' }),
      step({ nodeId: 'mask', type: 'guard' }),
      step({ nodeId: 'known', type: 'condition', output: 'false' }),
      step({ nodeId: 'check', type: 'decision', output: 'no' }),
      step({ nodeId: 'unset', type: 'condition', output: null }),
      step({ nodeId: 'model', type: 'inference' }),
      step({ nodeId: 'restore', type: 'restore', phase: 'response' }),
    ];
    expect(workflowPathHeader({ steps })).toBe('request>mask>known:false>check:no>unset>model');
    expect(workflowPathHeader({ steps: [] })).toBe('');
  });
});
