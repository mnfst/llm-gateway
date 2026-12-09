import { existsSync } from 'fs';

/**
 * Where a self-hosted install runs, as sent in the telemetry report. Read from
 * the markers each platform sets, and only which marker exists leaves the
 * install: a Railway project id or a Fly app name never does.
 */
export const DEPLOYMENTS = [
  'heroku',
  'railway',
  'render',
  'fly',
  'koyeb',
  'coolify',
  'cloud-run',
  'aws-ecs',
  'kubernetes',
  'docker',
  'podman',
  'bare',
] as const;
export type Deployment = (typeof DEPLOYMENTS)[number];

/**
 * Hosting platforms first: several of them run containers on Kubernetes or
 * Docker, so the generic markers would hide them.
 */
const PLATFORM_MARKERS: ReadonlyArray<readonly [Deployment, readonly string[]]> = [
  ['heroku', ['DYNO']],
  ['railway', ['RAILWAY_ENVIRONMENT_ID', 'RAILWAY_PROJECT_ID', 'RAILWAY_SERVICE_ID']],
  ['render', ['RENDER_SERVICE_ID']],
  ['fly', ['FLY_APP_NAME']],
  ['koyeb', ['KOYEB_APP_NAME', 'KOYEB_PUBLIC_DOMAIN']],
  ['coolify', ['COOLIFY_FQDN', 'COOLIFY_URL']],
  ['cloud-run', ['K_SERVICE']],
  ['aws-ecs', ['ECS_CONTAINER_METADATA_URI_V4', 'ECS_CONTAINER_METADATA_URI']],
  ['kubernetes', ['KUBERNETES_SERVICE_HOST']],
];

export function detectDeployment(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): Deployment {
  for (const [deployment, markers] of PLATFORM_MARKERS) {
    if (markers.some((name) => (env[name] ?? '').trim() !== '')) return deployment;
  }
  try {
    if (exists('/.dockerenv')) return 'docker';
    if (exists('/run/.containerenv')) return 'podman';
  } catch {
    // An unreadable filesystem root is not a container we can name.
  }
  return 'bare';
}
