import { labelRefusedVars } from './label-refusal';
import { formatManifestError } from '../../common/errors/error-codes';

describe('labelRefusedVars', () => {
  it('names the refused value', () => {
    const vars = labelRefusedVars({ name: 'project', value: 'acme', allowed: ['demo', 'other'] });
    expect(formatManifestError('M205', vars)).toContain(
      'This key only accepts project: demo, other. The request sent project: acme.',
    );
  });

  it('says the request sent no value, and how to send one', () => {
    const vars = labelRefusedVars({ name: 'project', value: null, allowed: ['demo', 'other'] });
    expect(formatManifestError('M205', vars)).toContain(
      'This key only accepts project: demo, other. The request sent no project. Add it with the x-manifest-labels header.',
    );
  });
});
