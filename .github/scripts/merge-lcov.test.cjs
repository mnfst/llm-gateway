'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mergeLcov } = require('./merge-lcov.cjs');

const report = (file, ...lines) => [`SF:${file}`, ...lines, 'end_of_record', ''].join('\n');
const linesOf = (merged) => merged.trimEnd().split('\n');

test('adds up the hits of a file both shards report', () => {
  const merged = linesOf(
    mergeLcov([
      report('a.ts', 'FN:1,run', 'FNDA:0,run', 'DA:1,1', 'DA:2,0', 'BRDA:2,0,0,-', 'BRDA:2,0,1,0'),
      report('a.ts', 'FN:1,run', 'FNDA:3,run', 'DA:1,1', 'DA:2,4', 'BRDA:2,0,0,4', 'BRDA:2,0,1,0'),
    ]),
  );
  for (const line of ['FNDA:3,run', 'DA:1,2', 'DA:2,4', 'BRDA:2,0,0,4', 'BRDA:2,0,1,0']) {
    assert.ok(merged.includes(line), line);
  }
  for (const line of ['FNF:1', 'FNH:1', 'LF:2', 'LH:2', 'BRF:2', 'BRH:1']) {
    assert.ok(merged.includes(line), line);
  }
});

test('keeps files and lines only one shard reports', () => {
  const merged = mergeLcov([
    report('b.ts', 'DA:1,1'),
    report('a.ts', 'DA:7,0'),
    report('a.ts', 'DA:3,2'),
  ]);
  assert.match(merged, /SF:a\.ts\n[^S]*DA:3,2\nDA:7,0\nLF:2\nLH:1/);
  assert.match(merged, /SF:b\.ts\n[^S]*DA:1,1\nLF:1\nLH:1/);
  assert.ok(merged.indexOf('SF:a.ts') < merged.indexOf('SF:b.ts'), 'files are sorted');
});

test('matches functions that share a name by position', () => {
  const merged = linesOf(
    mergeLcov([
      report('a.ts', 'FNDA:1,get', 'FNDA:0,get'),
      report('a.ts', 'FNDA:1,get', 'FNDA:0,get'),
    ]),
  );
  assert.deepEqual(
    merged.filter((l) => l.startsWith('FNDA')),
    ['FNDA:2,get', 'FNDA:0,get'],
  );
});

test('leaves a branch nobody reached unreached', () => {
  const one = report('a.ts', 'BRDA:1,0,0,-');
  assert.match(mergeLcov([one, one]), /BRDA:1,0,0,-\nBRF:1\nBRH:0/);
});

test('writes paths from the repo root', () => {
  const merged = mergeLcov([report('src/a.ts', 'DA:1,1')], 'packages/x');
  assert.ok(linesOf(merged).includes('SF:packages/x/src/a.ts'));
});
