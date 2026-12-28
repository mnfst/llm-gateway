'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { movingTags } = require('./docker-moving-tags.cjs');

const PUBLISHED = [
  '5.9.0',
  '5.58.0',
  '6',
  '6.9',
  '6.9.2',
  '6.18.0',
  '6.18.10',
  '6.41.0',
  'latest',
  'sha-1a2b3c4',
];
const tags = (version, published = PUBLISHED) =>
  Object.entries(movingTags(version, published))
    .filter(([, moves]) => moves)
    .map(([tag]) => tag);

test('a new highest version takes every moving tag', () => {
  assert.deepEqual(tags('6.41.1'), ['latest', 'major', 'minor']);
  assert.deepEqual(tags('6.42.0'), ['latest', 'major', 'minor']);
  assert.deepEqual(tags('7.0.0'), ['latest', 'major', 'minor']);
});

test('publishing the highest version again keeps its tags', () => {
  assert.deepEqual(tags('6.41.0'), ['latest', 'major', 'minor']);
});

test('a hotfix of an older minor only takes that minor', () => {
  assert.deepEqual(tags('6.18.11'), ['minor']);
  assert.deepEqual(tags('6.10.1'), ['minor']);
});

test('a hotfix of an older major takes that major, not latest', () => {
  assert.deepEqual(tags('5.58.1'), ['major', 'minor']);
});

test('an older patch takes no moving tag, and numbers do not compare as text', () => {
  assert.deepEqual(tags('6.18.2'), []);
  assert.deepEqual(tags('6.9.1'), []);
});

test('a pre-release takes no moving tag and does not hold back a stable release', () => {
  assert.deepEqual(tags('6.42.0-beta.1'), []);
  assert.deepEqual(tags('6.41.1', [...PUBLISHED, '6.42.0-beta.1']), ['latest', 'major', 'minor']);
});

test('the command writes its result to the job output and refuses an empty tag list', () => {
  const script = path.join(__dirname, 'docker-moving-tags.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docker-moving-tags-'));
  const output = path.join(dir, 'output');
  const env = { ...process.env, GITHUB_OUTPUT: output };
  const run = (input) => spawnSync(process.execPath, [script, '6.18.11'], { input, env });
  assert.equal(run('6.18.10\n6.41.0\n').status, 0);
  assert.equal(fs.readFileSync(output, 'utf8'), 'latest=false\nmajor=false\nminor=true\n');
  assert.notEqual(run('').status, 0);
  fs.rmSync(dir, { recursive: true });
});
