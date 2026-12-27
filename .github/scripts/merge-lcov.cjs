#!/usr/bin/env node
// Merges the lcov reports of test shards into one, so Codecov gets the same
// single report an unsharded run writes.
//
//   node merge-lcov.cjs <package dir> <input> [<input>...]
//
// Every shard instruments the same sources the same way, so a file has the same
// lines, functions and branches in each report and merging is adding up hits.
// Writes <package dir>/coverage/lcov.info, with paths from the repo root: the
// tools write them from the package, and two packages can both have src/x.ts.
'use strict';

const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

/** Splits a record line into what it identifies and how often it was hit. */
function parseEntry(line) {
  let m;
  if ((m = /^DA:(\d+),(\d+)/.exec(line))) return { type: 'DA', id: m[1], hits: Number(m[2]) };
  if ((m = /^FNDA:(\d+),(.*)$/.exec(line))) return { type: 'FNDA', id: m[2], hits: Number(m[1]) };
  if ((m = /^BRDA:(.+),(\d+|-)$/.exec(line))) {
    return { type: 'BRDA', id: m[1], hits: m[2] === '-' ? null : Number(m[2]) };
  }
  if ((m = /^FN:(.*)$/.exec(line))) return { type: 'FN', id: m[1], hits: 0 };
  return null;
}

function addHits(a, b) {
  return a === null ? b : b === null ? a : a + b;
}

function mergeLcov(reports, packageDir = '') {
  const files = new Map();
  for (const report of reports) {
    let entries = null;
    let seen = null;
    for (const line of report.split(/\r?\n/)) {
      if (line.startsWith('SF:')) {
        const file = path.posix.join(packageDir, line.slice(3));
        if (!files.has(file)) files.set(file, new Map());
        entries = files.get(file);
        seen = new Map();
        continue;
      }
      const entry = entries && parseEntry(line);
      if (!entry) continue;
      // Two functions of a file can share a name: the nth one matches the nth one.
      const base = `${entry.type}:${entry.id}`;
      const nth = seen.get(base) ?? 0;
      seen.set(base, nth + 1);
      const key = `${base}#${nth}`;
      const known = entries.get(key);
      if (known) known.hits = addHits(known.hits, entry.hits);
      else entries.set(key, entry);
    }
  }
  return [...files.keys()]
    .sort()
    .map((file) => formatFile(file, [...files.get(file).values()]))
    .join('');
}

function formatFile(file, entries) {
  const of = (type) => entries.filter((e) => e.type === type);
  const hit = (list) => list.filter((e) => e.hits > 0).length;
  const [fn, fnda, da, brda] = [of('FN'), of('FNDA'), of('DA'), of('BRDA')];
  da.sort((a, b) => Number(a.id) - Number(b.id));
  return [
    'TN:',
    `SF:${file}`,
    ...fn.map((e) => `FN:${e.id}`),
    `FNF:${fnda.length}`,
    `FNH:${hit(fnda)}`,
    ...fnda.map((e) => `FNDA:${e.hits},${e.id}`),
    ...da.map((e) => `DA:${e.id},${e.hits}`),
    `LF:${da.length}`,
    `LH:${hit(da)}`,
    ...brda.map((e) => `BRDA:${e.id},${e.hits ?? '-'}`),
    `BRF:${brda.length}`,
    `BRH:${hit(brda)}`,
    'end_of_record',
    '',
  ].join('\n');
}

function main([packageDir, ...inputs]) {
  if (!packageDir || inputs.length === 0) {
    console.error('Usage: merge-lcov.cjs <package dir> <input> [<input>...]');
    process.exit(1);
  }
  const reports = inputs.map((file) => readFileSync(file, 'utf8'));
  const empty = inputs.filter((_, i) => !reports[i].includes('SF:'));
  if (empty.length > 0) {
    console.error(`No coverage in: ${empty.join(', ')}`);
    process.exit(1);
  }
  const output = path.join(packageDir, 'coverage', 'lcov.info');
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, mergeLcov(reports, packageDir));
  console.log(`Merged ${inputs.length} reports into ${output}`);
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { mergeLcov };
