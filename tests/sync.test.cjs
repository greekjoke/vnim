'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('Синхронизация: games/stars.js соответствует games/stars.json', async function () {
  const { buildWrapper, collect } = await import('../tools/sync-game-metadata.mjs');
  const items = await collect();
  assert.ok(items.length >= 1);
  for (const { gameId, descriptor } of items) {
    const wrapperPath = path.join(root, 'games', gameId + '.js');
    const actual = fs.readFileSync(wrapperPath, 'utf8');
    assert.equal(actual, buildWrapper(descriptor), 'обёртка ' + gameId + ' устарела');
  }
});

test('Метаданные «Считаем звёзды»: опции и значения по умолчанию', function () {
  const descriptor = JSON.parse(fs.readFileSync(path.join(root, 'games', 'stars.json'), 'utf8'));
  assert.equal(descriptor.gameId, 'stars');
  assert.equal(descriptor.title, 'Считаем звёзды');
  assert.equal(descriptor.styles, true);
  assert.deepEqual(descriptor.options.map(function (o) { return o.code; }), ['speed', 'contrast', 'background', 'duration']);
  const byCode = {};
  for (const option of descriptor.options) {
    byCode[option.code] = option;
  }
  assert.equal(byCode.speed.default, 'Нормально');
  assert.deepEqual(byCode.speed.options, ['Медленно', 'Нормально', 'Быстро']);
  assert.equal(byCode.contrast.default, 'Нормально');
  assert.deepEqual(byCode.contrast.options, ['Слабый', 'Нормально', 'Сильный']);
  assert.equal(byCode.background.default, '#5f7669');
  assert.deepEqual(byCode.background.options, ['#F2F0EB', '#8e8368', '#5f7669', '#4d5670', '#694d70']);
  assert.equal(byCode.duration.default, '2 минуты');
  assert.deepEqual(byCode.duration.options, ['30 секунд', '1 минута', '2 минуты', '5 минут']);
});

test('index.html подключает все скрипты ядра и метаданные игры', function () {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = ['Logger', 'EventBus', 'Storage', 'TabGuard', 'StatsManager', 'Router', 'GameRegistry', 'RoundController', 'UI', 'Framework'];
  let previous = -1;
  for (const name of scripts) {
    const marker = 'js/vnim/' + name + '.js';
    const position = html.indexOf(marker);
    assert.ok(position > previous, 'скрипт ' + marker + ' отсутствует или нарушен порядок');
    previous = position;
  }
  assert.ok(html.indexOf('games/stars.js') !== -1);
  assert.ok(html.indexOf("VNIM.joinGame('stars')") !== -1);
});
