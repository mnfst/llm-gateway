import type { AgentWorkflow } from '../../../entities/agent-workflow.entity';
import { NOW, masking, rowOf, workflowServiceOnMocks } from './workflow.service.helpers';

describe('WorkflowService.getActive', () => {
  let m: ReturnType<typeof workflowServiceOnMocks>;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(NOW));
    m = workflowServiceOnMocks();
  });
  afterEach(() => jest.useRealTimers());

  describe('while a read is under way', () => {
    /** A read of the row that ends when the test says so. */
    const heldRead = () => {
      let answer: (row: AgentWorkflow | null) => void = () => undefined;
      let fail: (error: Error) => void = () => undefined;
      m.findOne.mockImplementationOnce(
        () =>
          new Promise<AgentWorkflow | null>((resolve, reject) => {
            answer = resolve;
            fail = reject;
          }),
      );
      return { answer: (row: AgentWorkflow | null) => answer(row), fail: (e: Error) => fail(e) };
    };

    it('shares one read between the requests of a key that arrive together', async () => {
      const read = heldRead();
      const requests = [1, 2, 3].map(() => m.service.getActive('agent-1'));
      const other = m.service.getActive('agent-2');
      read.answer(rowOf({ enabled: true }));

      const answers = await Promise.all(requests);
      expect(answers[0]).toEqual({ definition: masking() });
      expect(answers[1]).toBe(answers[0]);
      expect(answers[2]).toBe(answers[0]);
      expect(await other).toBeNull();
      // One read for the three requests of agent-1, one for agent-2.
      expect(m.findOne).toHaveBeenCalledTimes(2);
      expect(await m.service.getActive('agent-1')).toBe(answers[0]);
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });

    it('does not cache what a read found before the workflow was saved', async () => {
      const stale = heldRead();
      const early = m.service.getActive('agent-1');
      // The key is saved, switched off, while the read is on its way.
      m.dropCached('agent-1');
      m.findOne.mockResolvedValue(rowOf({ enabled: false }));
      // A request that arrives after the save reads the row itself.
      const late = m.service.getActive('agent-1');
      stale.answer(rowOf({ enabled: true }));

      expect(await early).toEqual({ definition: masking() });
      expect(await late).toBeNull();
      expect(m.findOne).toHaveBeenCalledTimes(2);
      // What is cached is what the later read found, whichever ended last.
      expect(await m.service.getActive('agent-1')).toBeNull();
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });

    it('reads again after a save that no later request followed', async () => {
      const stale = heldRead();
      const early = m.service.getActive('agent-1');
      m.dropCached('agent-1');
      stale.answer(rowOf({ enabled: true }));
      await early;

      m.findOne.mockResolvedValue(null);
      expect(await m.service.getActive('agent-1')).toBeNull();
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });

    it('fails every request that shared a read the database refused, and caches nothing', async () => {
      const read = heldRead();
      const requests = [1, 2].map(() => m.service.getActive('agent-1'));
      read.fail(new Error('connection lost'));

      for (const request of requests) await expect(request).rejects.toThrow('connection lost');
      expect(m.findOne).toHaveBeenCalledTimes(1);

      m.findOne.mockResolvedValue(rowOf({ enabled: true }));
      expect(await m.service.getActive('agent-1')).toEqual({
        definition: masking(),
      });
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });

    it('keeps the read of a later request when a failed stale one ends after it started', async () => {
      const stale = heldRead();
      const early = m.service.getActive('agent-1');
      m.dropCached('agent-1');
      const fresh = heldRead();
      const late = m.service.getActive('agent-1');
      stale.fail(new Error('connection lost'));
      await expect(early).rejects.toThrow('connection lost');

      // The later read is still the one requests share.
      const joined = m.service.getActive('agent-1');
      fresh.answer(rowOf({ enabled: true }));
      expect(await late).toEqual({ definition: masking() });
      expect(await joined).toBe(await late);
      expect(m.findOne).toHaveBeenCalledTimes(2);
    });
  });
});
