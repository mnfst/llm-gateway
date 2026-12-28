const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'docker', file), 'utf8');

// Settings of docker/.env.example (`# NAME=value` or `NAME=value`) and of the
// "Environment variables" table of the Docker README (`| `NAME` / `NAME` |`).
function documentedSettings() {
  const example = [...read('.env.example').matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)];
  const rows = [...read('DOCKER_README.md').matchAll(/^\| (`[A-Z][^|]*) \|/gm)];
  const table = rows.flatMap((row) => [...row[1].matchAll(/`([A-Z][A-Z0-9_]+)`/g)]);
  assert.ok(example.length > 50 && table.length > 10, 'could not read the documented settings');
  return [...new Set([...example, ...table].map((match) => match[1]))];
}

// Compose only takes from `.env` what the file names: `${NAME…}` or a bare `- NAME`.
test('docker-compose.yml reads every documented setting', () => {
  const compose = read('docker-compose.yml').replace(/^\s*#.*$/gm, '');
  const missing = documentedSettings().filter(
    (name) => !new RegExp(`\\$\\{${name}[:}]|^\\s*- ${name}$`, 'm').test(compose),
  );
  assert.deepEqual(missing, []);
});
