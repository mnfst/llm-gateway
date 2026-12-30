import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller';
import { ShutdownService } from './shutdown.service';

/** Build a HealthController with a stub ShutdownService in the given state. */
function makeController(isShuttingDown = false): HealthController {
  return new HealthController({
    isShuttingDown: () => isShuttingDown,
  } as unknown as ShutdownService);
}

describe('HealthController', () => {
  let controller: HealthController;

  beforeEach(() => {
    controller = makeController();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns healthy status', () => {
    const result = controller.getHealth();
    expect(result.status).toBe('healthy');
  });

  it('does not expose mode or devMode fields', () => {
    const result = controller.getHealth();
    expect(result).not.toHaveProperty('mode');
    expect(result).not.toHaveProperty('devMode');
    expect(result).not.toHaveProperty('version');
  });

  describe('draining', () => {
    it('throws 503 ServiceUnavailable while shutting down so the edge stops routing', () => {
      const drainingController = makeController(true);
      expect(() => drainingController.getHealth()).toThrow(ServiceUnavailableException);
    });

    it('reports shutting_down status and uptime in the 503 body', () => {
      const fixedNow = 1_700_000_000_000;
      jest.spyOn(Date, 'now').mockReturnValue(fixedNow);
      const drainingController = makeController(true);

      let caught: ServiceUnavailableException | undefined;
      try {
        drainingController.getHealth();
      } catch (err) {
        caught = err as ServiceUnavailableException;
      }

      expect(caught).toBeInstanceOf(ServiceUnavailableException);
      expect(caught?.getResponse()).toMatchObject({
        status: 'shutting_down',
        uptime_seconds: 0,
      });
    });
  });

  describe('uptime calculation', () => {
    it('reflects the correct wall-clock delta using Math.floor (sub-second deltas truncate to 0)', () => {
      const constructionTime = 1_700_000_000_000;
      const dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(constructionTime);

      const freshController = makeController();

      // 999ms after construction is still less than 1s — floor to 0.
      dateNowSpy.mockReturnValue(constructionTime + 999);
      expect(freshController.getHealth().uptime_seconds).toBe(0);

      // Exactly 1s elapsed.
      dateNowSpy.mockReturnValue(constructionTime + 1_000);
      expect(freshController.getHealth().uptime_seconds).toBe(1);

      // Exactly 1 hour elapsed.
      dateNowSpy.mockReturnValue(constructionTime + 3_600_000);
      expect(freshController.getHealth().uptime_seconds).toBe(3_600);
    });
  });
});
