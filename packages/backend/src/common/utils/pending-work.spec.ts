import { settlePendingWork, trackPendingWork } from './pending-work';

describe('pending work', () => {
  it('returns at once when nothing is tracked', async () => {
    await expect(settlePendingWork(1000)).resolves.toBe(0);
  });

  it('hands the tracked promise back unchanged', async () => {
    await expect(trackPendingWork(Promise.resolve('row'))).resolves.toBe('row');
    await expect(trackPendingWork(Promise.reject(new Error('db down')))).rejects.toThrow('db down');
    await expect(settlePendingWork(1000)).resolves.toBe(0);
  });

  it('waits for work started by the work it is waiting for', async () => {
    const steps: string[] = [];
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    void trackPendingWork(
      wait(5).then(() => {
        steps.push('recording');
        void trackPendingWork(wait(5).then(() => void steps.push('row')));
      }),
    );

    await expect(settlePendingWork(1000)).resolves.toBe(0);
    expect(steps).toEqual(['recording', 'row']);
  });

  it('gives up at the deadline and says how much is left', async () => {
    let finish!: () => void;
    const stuck = trackPendingWork(new Promise<void>((resolve) => (finish = resolve)));

    await expect(settlePendingWork(10)).resolves.toBe(1);

    finish();
    await stuck;
  });
});
