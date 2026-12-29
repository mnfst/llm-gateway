const { test } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// Settings docker-compose.yml takes from `.env` for the manifest service:
// `- NAME=${NAME…}` or a bare `- NAME`.
function composeSettings() {
  const compose = fs.readFileSync(path.join(ROOT, 'docker/docker-compose.yml'), 'utf8');
  const service = compose.slice(compose.indexOf('environment:'), compose.indexOf('depends_on:'));
  const names = [...service.matchAll(/^ +- ([A-Z][A-Z0-9_]+)(?:=\$\{.*)?$/gm)].map((m) => m[1]);
  assert.ok(names.length > 50, 'could not read the Compose settings');
  return names;
}

// Runs `start.sh up` with a fake `container` CLI and returns the arguments of the
// command that starts Manifest.
function startManifest(settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-containers-test-'));
  const log = path.join(dir, 'args');
  const stub = (name, body) =>
    fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  stub(
    'container',
    `case "$*" in
  "inspect "*) echo '{"state": "running", "ipv4Address": "10.0.0.2", "ipv4Gateway": "10.0.0.1"}' ;;
  *"--name mnfst-manifest "*) printf '%s\\n' "$@" > '${log}' ;;
esac`,
  );
  stub('curl', 'exit 0');
  fs.writeFileSync(path.join(dir, '.env'), settings.map((line) => `${line}\n`).join(''));
  const env = { PATH: `${dir}:${process.env.PATH}`, MANIFEST_ENV_FILE: path.join(dir, '.env') };
  const script = path.join(ROOT, 'deploy/apple-containers/start.sh');
  const result = spawnSync('bash', [script, 'up'], { env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const args = fs.readFileSync(log, 'utf8').trimEnd().split('\n');
  fs.rmSync(dir, { recursive: true });
  return args;
}

test('start.sh passes every setting docker-compose.yml passes', () => {
  const names = composeSettings();
  const args = startManifest(names.map((name) => `${name}=1234`));
  assert.deepEqual(
    names.filter((name) => !args.includes(`${name}=1234`)),
    [],
  );
});

test('start.sh runs the version set in MANIFEST_VERSION, latest by default', () => {
  const image = (...settings) => startManifest(['BETTER_AUTH_SECRET=x', ...settings]).at(-1);
  assert.equal(image('MANIFEST_VERSION=6.35'), 'manifestdotbuild/manifest:6.35');
  assert.equal(image(), 'manifestdotbuild/manifest:latest');
});

test('start.sh passes no empty value for a setting that is not set', () => {
  const args = startManifest(['BETTER_AUTH_SECRET=x', 'EMAIL_FROM=']);
  assert.deepEqual(
    args.filter((arg) => /^[A-Z0-9_]+=$/.test(arg)),
    [],
  );
});
