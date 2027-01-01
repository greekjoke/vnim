#!/usr/bin/env node
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gamesDir = path.join(root, 'games');

export function buildWrapper(descriptor) {
  const json = JSON.stringify(descriptor, null, 2);
  return [
    '/* Сгенерировано из games/' + descriptor.gameId + '.json командой node tools/sync-game-metadata.mjs.',
    '   Не редактировать вручную: правьте JSON и запускайте генератор. */',
    '(function (global) {',
    "  'use strict';",
    '  global.VNIM = global.VNIM || {};',
    '  global.VNIM.gameDescriptors = global.VNIM.gameDescriptors || {};',
    "  global.VNIM.gameDescriptors['" + descriptor.gameId + "'] = " + json.replace(/\n/g, '\n  ') + ';',
    "})(typeof globalThis !== 'undefined' ? globalThis : this);",
    ''
  ].join('\n');
}

export async function collect() {
  const entries = await readdir(gamesDir);
  const files = entries.filter((name) => name.endsWith('.json')).sort();
  const result = [];
  for (const file of files) {
    const gameId = path.basename(file, '.json');
    const raw = await readFile(path.join(gamesDir, file), 'utf8');
    const descriptor = JSON.parse(raw);
    if (descriptor.gameId !== gameId) {
      throw new Error('В файле games/' + file + ' поле gameId не совпадает с именем файла');
    }
    result.push({ gameId, descriptor });
  }
  return result;
}

async function main() {
  const check = process.argv.includes('--check');
  let changed = 0;
  let stale = 0;
  const items = await collect();
  for (const { gameId, descriptor } of items) {
    const target = path.join(gamesDir, gameId + '.js');
    const content = buildWrapper(descriptor);
    let current = null;
    try {
      current = await readFile(target, 'utf8');
    } catch (error) {
      current = null;
    }
    if (current === content) {
      continue;
    }
    if (check) {
      stale += 1;
      console.error('Устарела обёртка games/' + gameId + '.js — запустите node tools/sync-game-metadata.mjs');
    } else {
      await writeFile(target, content, 'utf8');
      changed += 1;
      console.log('Обновлена обёртка games/' + gameId + '.js');
    }
  }
  if (check && stale > 0) {
    process.exitCode = 1;
  } else if (!check) {
    console.log('Готово: файлов JSON — ' + items.length + ', обновлено обёрток — ' + changed);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
