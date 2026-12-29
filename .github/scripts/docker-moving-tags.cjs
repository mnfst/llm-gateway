#!/usr/bin/env node
// Decides which moving Docker tags a release may take: `latest`, `{major}` and
// `{major}.{minor}` only ever point to the highest stable version they cover, so
// publishing an older or hotfix version never downgrades the installs on them.
//
//   node docker-moving-tags.cjs <version> < published-tags.txt
//
// Reads the published tags on stdin, one per line. Writes latest/major/minor
// (true or false) to $GITHUB_OUTPUT (or stdout locally).
'use strict';

const { appendFileSync, readFileSync } = require('node:fs');

const STABLE = /^v?(\d+)\.(\d+)\.(\d+)$/;

const parse = (tag) => STABLE.exec(tag)?.slice(1).map(Number) ?? null;

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function movingTags(version, publishedTags) {
  const release = parse(version);
  if (!release) return { latest: false, major: false, minor: false };
  const newer = publishedTags.map(parse).filter((tag) => tag && compare(tag, release) > 0);
  return {
    latest: newer.length === 0,
    major: !newer.some((tag) => tag[0] === release[0]),
    minor: !newer.some((tag) => tag[0] === release[0] && tag[1] === release[1]),
  };
}

function main() {
  const published = readFileSync(0, 'utf8').split('\n').filter(Boolean);
  // The registry always has releases: none in the list means it was not read.
  if (!published.some(parse)) throw new Error('No published version in the tag list');
  const result = movingTags(process.argv[2] ?? '', published);
  const lines = Object.entries(result).map(([tag, moves]) => `${tag}=${moves}\n`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join(''));
  process.stdout.write(lines.join(''));
}

module.exports = { movingTags };

if (require.main === module) main();
