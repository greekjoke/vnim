'use strict';

const path = require('node:path');

const files = [
  'infrastructure.test.cjs',
  'stats.test.cjs',
  'registry.test.cjs',
  'round.test.cjs',
  'stars.test.cjs',
  'sync.test.cjs'
];

for (const file of files) {
  require(path.join(__dirname, file));
}
