'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { StatsManager } = require('../js/vnim/StatsManager.js');
const { Storage, MemoryBackend } = require('../js/vnim/Storage.js');

function createStats(now) {
  const backend = new MemoryBackend();
  const storage = new Storage({ backend: backend });
  let time = now || 1700000000000;
  const stats = new StatsManager({
    storage: storage,
    now: function () { return time; }
  });
  return {
    stats: stats,
    storage: storage,
    backend: backend,
    setTime: function (value) { time = value; }
  };
}

test('Stats: новый раунд учитывается один раз, повторные обновления не накапливают время и баллы', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1', startedAt: '2026-01-01T10:00:00.000Z' });
  for (let i = 1; i <= 10; i += 1) {
    stats.updateRound('stars', { duration: i, score: i * 2 });
    stats.persist('stars');
  }
  let stat = stats.getStat('stars');
  assert.equal(stat.rounds, 1);
  assert.equal(stat.lastRoundId, 'r1');
  assert.equal(stat.firstRoundAt, '2026-01-01T10:00:00.000Z');
  assert.equal(stat.durationAll, 10);
  assert.equal(stat.scoreAllRounds, 20);
  assert.equal(stat.finished, 0);
  assert.equal(stat.durationFinished, 0);
  assert.equal(stat.scoreAllFinished, 0);
  assert.equal(stat.qualityAllRounds, 0);
  assert.equal(stats.getRound('stars').duration, 10);
});

test('Stats: нормальное завершение добавляет finished-поля и качество', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1', startedAt: '2026-01-01T10:00:00.000Z' });
  stats.updateRound('stars', { duration: 120, score: 15 });
  stats.finishRound('stars', { quality: 80, details: { shown: 16, clicks: 15 } });
  const stat = stats.getStat('stars');
  assert.equal(stat.rounds, 1);
  assert.equal(stat.finished, 1);
  assert.equal(stat.durationAll, 120);
  assert.equal(stat.durationFinished, 120);
  assert.equal(stat.scoreAllRounds, 15);
  assert.equal(stat.scoreAllFinished, 15);
  assert.equal(stat.qualityAllRounds, 80);
  assert.equal(stat.qualityFinishedRounds, 80);
  const round = stats.getRound('stars');
  assert.equal(round.isFinished, true);
  assert.equal(round.quality, 80);
  assert.ok(round.finishedAt);
  assert.deepEqual(stats.getDetails('stars'), { shown: 16, clicks: 15 });
});

test('Stats: прерванный раунд учитывается в rounds/durationAll/scoreAllRounds, но не в finished-полях', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1', startedAt: '2026-01-01T10:00:00.000Z' });
  stats.updateRound('stars', { duration: 45, score: 7 });
  stats.abortRound('stars');
  const stat = stats.getStat('stars');
  assert.equal(stat.rounds, 1);
  assert.equal(stat.finished, 0);
  assert.equal(stat.durationAll, 45);
  assert.equal(stat.durationFinished, 0);
  assert.equal(stat.scoreAllRounds, 7);
  assert.equal(stat.scoreAllFinished, 0);
  assert.equal(stat.qualityAllRounds, 0);
  assert.equal(stat.qualityFinishedRounds, 0);
  const round = stats.getRound('stars');
  assert.equal(round.isFinished, false);
  assert.equal(round.finishedAt, null);
  assert.equal(round.quality, 0);
});

test('Stats: несколько раундов накапливаются корректно и повторная фиксация идемпотентна', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1', startedAt: '2026-01-01T10:00:00.000Z' });
  stats.updateRound('stars', { duration: 60, score: 10 });
  stats.finishRound('stars', { quality: 90 });
  const afterFirst = stats.finishRound('stars', { quality: 10 });
  assert.equal(afterFirst.qualityAllRounds, 90);
  stats.startRound('stars', { roundId: 'r2', startedAt: '2026-01-01T10:05:00.000Z' });
  stats.updateRound('stars', { duration: 30, score: 4 });
  stats.abortRound('stars');
  stats.abortRound('stars');
  stats.startRound('stars', { roundId: 'r3', startedAt: '2026-01-01T10:10:00.000Z' });
  stats.updateRound('stars', { duration: 20, score: 5 });
  stats.finishRound('stars', { quality: 50 });
  const stat = stats.getStat('stars');
  assert.equal(stat.rounds, 3);
  assert.equal(stat.finished, 2);
  assert.equal(stat.durationAll, 110);
  assert.equal(stat.durationFinished, 80);
  assert.equal(stat.scoreAllRounds, 19);
  assert.equal(stat.scoreAllFinished, 15);
  assert.equal(stat.qualityAllRounds, 140);
  assert.equal(stat.qualityFinishedRounds, 140);
  assert.equal(stat.lastRoundId, 'r3');
  assert.equal(stat.firstRoundAt, '2026-01-01T10:00:00.000Z');
});

test('Stats: восстановление после перезагрузки фиксирует незавершённый раунд как прерванный без двойного счёта', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1', startedAt: '2026-01-01T10:00:00.000Z' });
  stats.updateRound('stars', { duration: 12, score: 3 });
  stats.persist('stars');

  // Имитируем перезагрузку: новый экземпляр поверх того же backend.
  const storage2 = new Storage({ backend: ctx.backend });
  const stats2 = new StatsManager({ storage: storage2 });
  const recovered = stats2.recoverGame('stars');
  assert.equal(recovered.rounds, 1);
  assert.equal(recovered.finished, 0);
  assert.equal(recovered.durationAll, 12);
  assert.equal(recovered.scoreAllRounds, 3);
  assert.equal(recovered.qualityAllRounds, 0);
  assert.equal(stats2.getRound('stars').isFinished, false);
  assert.equal(stats2.getRound('stars').quality, 0);

  // Повторное восстановление ничего не меняет.
  const again = stats2.recoverGame('stars');
  assert.equal(again.durationAll, 12);
  assert.equal(again.rounds, 1);
});

test('Stats: если roundState очищен, статистика сбрасывается', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  stats.startRound('stars', { roundId: 'r1' });
  stats.updateRound('stars', { duration: 10, score: 1 });
  stats.finishRound('stars', { quality: 50 });
  ctx.storage.removeItem('roundState:stars');
  const stats2 = new StatsManager({ storage: ctx.storage });
  assert.equal(stats2.recoverGame('stars'), null);
  assert.equal(stats2.getStat('stars'), null);
});

test('Stats: настройки по умолчанию, игнорирование лишних кодов и сохранение изменений', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  const desc = {
    gameId: 'stars',
    options: [
      { code: 'speed', type: 'list', options: ['Медленно', 'Нормально', 'Быстро'], default: 'Нормально' },
      { code: 'contrast', type: 'list', options: ['Слабый', 'Нормально', 'Сильный'], default: 'Нормально' },
      { code: 'volume', type: 'range', range: [0, 1], default: 0.5 },
      { code: 'sound', type: 'bool', default: false }
    ]
  };
  const defaults = stats.getOptions('stars', desc);
  assert.deepEqual(defaults, [
    { code: 'speed', value: 'Нормально' },
    { code: 'contrast', value: 'Нормально' },
    { code: 'volume', value: 0.5 },
    { code: 'sound', value: false }
  ]);

  stats.saveOptions('stars', [
    { code: 'speed', value: 'Быстро' },
    { code: 'contrast', value: 'Неизвестно' },
    { code: 'volume', value: 2 },
    { code: 'sound', value: true },
    { code: 'extra', value: 'лишнее' }
  ]);
  const loaded = stats.getOptions('stars', desc);
  assert.deepEqual(loaded, [
    { code: 'speed', value: 'Быстро' },
    { code: 'contrast', value: 'Нормально' },
    { code: 'volume', value: 0.5 },
    { code: 'sound', value: true }
  ]);
});

test('Stats: сводные запросы по списку игр', function () {
  const ctx = createStats();
  const stats = ctx.stats;
  assert.equal(stats.hasAnyStat(['stars', 'other']), false);
  stats.startRound('stars', { roundId: 'r1' });
  stats.updateRound('stars', { duration: 5, score: 1 });
  stats.finishRound('stars', { quality: 100 });
  assert.equal(stats.hasAnyStat(['stars', 'other']), true);
  assert.equal(stats.hasStat('other'), false);
  const all = stats.getAllStats(['stars', 'other']);
  assert.equal(all.length, 1);
  assert.equal(all[0].gameId, 'stars');
});
