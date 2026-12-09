import { DEPLOYMENTS, detectDeployment } from './deployment';

const none = () => false;

describe('detectDeployment', () => {
  it.each([
    ['heroku', { DYNO: 'web.1' }],
    ['railway', { RAILWAY_ENVIRONMENT_ID: 'e' }],
    ['render', { RENDER_SERVICE_ID: 'srv-1' }],
    ['fly', { FLY_APP_NAME: 'my-gateway' }],
    ['koyeb', { KOYEB_PUBLIC_DOMAIN: 'x.koyeb.app' }],
    ['coolify', { COOLIFY_FQDN: 'gw.example.com' }],
    ['cloud-run', { K_SERVICE: 'manifest' }],
    ['aws-ecs', { ECS_CONTAINER_METADATA_URI_V4: 'http://169.254.170.2/v4/x' }],
    ['kubernetes', { KUBERNETES_SERVICE_HOST: '10.0.0.1' }],
  ])('names %s from its marker', (expected, env) => {
    expect(detectDeployment(env, none)).toBe(expected);
  });

  it('names the hosting platform before the container runtime it runs on', () => {
    const env = { RENDER_SERVICE_ID: 'srv-1', KUBERNETES_SERVICE_HOST: '10.0.0.1' };
    expect(detectDeployment(env, () => true)).toBe('render');
  });

  it('falls back to the container runtime, then to bare', () => {
    expect(detectDeployment({}, (p) => p === '/.dockerenv')).toBe('docker');
    expect(detectDeployment({}, (p) => p === '/run/.containerenv')).toBe('podman');
    expect(detectDeployment({}, none)).toBe('bare');
  });

  it('ignores empty markers, as compose passes unset variables through', () => {
    expect(detectDeployment({ DYNO: '', FLY_APP_NAME: '  ' }, none)).toBe('bare');
  });

  it('treats an unreadable filesystem as bare', () => {
    const throws = () => {
      throw new Error('EACCES');
    };
    expect(detectDeployment({}, throws)).toBe('bare');
  });

  it('only ever returns a name from the fixed list', () => {
    expect(DEPLOYMENTS).toContain(detectDeployment({ FLY_APP_NAME: 'secret-app-name' }, none));
  });
});
