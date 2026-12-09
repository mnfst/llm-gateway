import { isSelfHosted } from '../common/utils/detect-self-hosted';
import type { InstallIdService } from '../telemetry/install-id.service';
import { buildTelemetryConfig } from '../telemetry/telemetry.config';
import { DiscoverySyncService } from './discovery-sync.service';

jest.mock('../common/utils/detect-self-hosted', () => ({
  isSelfHosted: jest.fn(),
}));
jest.mock('../telemetry/telemetry.config', () => ({
  buildTelemetryConfig: jest.fn(),
}));

const mockIsSelfHosted = isSelfHosted as jest.MockedFunction<typeof isSelfHosted>;
const mockTelemetryConfig = buildTelemetryConfig as jest.MockedFunction<
  typeof buildTelemetryConfig
>;
const INSTALL_ID = '11111111-1111-4111-8111-111111111111';

describe('DiscoverySyncService', () => {
  const originalNodeEnv = process.env['NODE_ENV'];
  const originalDiscoveryEndpoint = process.env['DISCOVERY_ENDPOINT'];
  let service: DiscoverySyncService;
  let fetchSpy: jest.SpyInstance;
  let getOrCreate: jest.Mock;

  const telemetry = (enabled: boolean) =>
    mockTelemetryConfig.mockReturnValue({ enabled, endpoint: 'x', manifestVersion: '6.0.0' });
  const sentBody = () => JSON.parse(fetchSpy.mock.calls[0][1].body as string);

  beforeEach(() => {
    process.env['NODE_ENV'] = 'production';
    delete process.env['DISCOVERY_ENDPOINT'];
    mockIsSelfHosted.mockReturnValue(true);
    telemetry(false);
    getOrCreate = jest.fn().mockResolvedValue({ install_id: INSTALL_ID });
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true } as Response);
    service = new DiscoverySyncService({ getOrCreate } as unknown as InstallIdService);
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    jest.clearAllMocks();
  });

  afterAll(() => {
    if (originalNodeEnv === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = originalNodeEnv;
    if (originalDiscoveryEndpoint === undefined) delete process.env['DISCOVERY_ENDPOINT'];
    else process.env['DISCOVERY_ENDPOINT'] = originalDiscoveryEndpoint;
  });

  it('posts the submission to the neutral Blue ingest endpoint', async () => {
    const submission = {
      name: 'Jane',
      email: 'jane@example.com',
      projectType: 'ai_agent',
      companySize: '2-10',
    };

    await service.submit(submission);

    expect(fetchSpy).toHaveBeenCalledWith('https://blue.manifest.build/v1/self-hosted/discovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(submission),
      signal: expect.any(AbortSignal),
    });
  });

  it('links the survey to the install when telemetry is on', async () => {
    telemetry(true);

    await service.submit({ email: 'jane@example.com', companySize: '2-10' });

    expect(sentBody()).toEqual({
      email: 'jane@example.com',
      companySize: '2-10',
      installId: INSTALL_ID,
    });
  });

  it('sends the survey unlinked when telemetry is off', async () => {
    await service.submit({ email: 'jane@example.com' });

    expect(getOrCreate).not.toHaveBeenCalled();
    expect(sentBody()).toEqual({ email: 'jane@example.com' });
  });

  it('still sends the survey when the install id cannot be read', async () => {
    telemetry(true);
    getOrCreate.mockRejectedValueOnce(new Error('db down'));

    await service.submit({ email: 'jane@example.com' });

    expect(sentBody()).toEqual({ email: 'jane@example.com' });
  });

  it('supports a local endpoint override for end-to-end testing', async () => {
    process.env['DISCOVERY_ENDPOINT'] = ' http://127.0.0.1:39102/v1/self-hosted/discovery ';

    await service.submit({ email: 'jane@example.com' });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://127.0.0.1:39102/v1/self-hosted/discovery',
      expect.any(Object),
    );
  });

  it('does not send Skip or whitespace-only submissions', async () => {
    await service.submit({});
    await service.submit({ name: '   ' });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not send outside a production self-hosted deployment', async () => {
    mockIsSelfHosted.mockReturnValue(false);
    await service.submit({ email: 'jane@example.com' });

    process.env['NODE_ENV'] = 'development';
    mockIsSelfHosted.mockReturnValue(true);
    await service.submit({ email: 'jane@example.com' });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not fail completion when Peacock rejects the submission', async () => {
    fetchSpy.mockResolvedValueOnce({ ok: false, status: 500 } as Response);

    await expect(service.submit({ email: 'jane@example.com' })).resolves.toBeUndefined();
  });

  it('does not fail completion when Peacock is unreachable', async () => {
    fetchSpy.mockRejectedValueOnce(new Error('network down'));

    await expect(service.submit({ email: 'jane@example.com' })).resolves.toBeUndefined();
  });
});
