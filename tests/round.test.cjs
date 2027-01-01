'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { RoundController } = require('../js/vnim/RoundController.js');
const { StatsManager } = require('../js/vnim/StatsManager.js');
const { Storage, MemoryBackend } = require('../js/vnim/Storage.js');
const { EventBus } = require('../js/vnim/EventBus.js');

function createRaf() {
  let nextId = 1;
  const pending = new Map();
  return {
    raf: function (cb) {
      const id = nextId += 1;
      pending.set(id, cb);
      return id;
    },
    caf: function (id) {
      pending.delete(id);
    },
    step: function (ts) {
      const entries = Array.from(pending.entries());
      pending.clear();
      for (const entry of entries) {
        entry[1](ts);
      }
    },
    pendingCount: function () {
      return pending.size;
    }
  };
}

function createTimers() {
  let nextId = 1;
  const timers = new Map();
  return {
    setTimeout: function (fn, ms) {
      const id = nextId += 1;
      timers.set(id, { fn: fn, ms: ms });
      return id;
    },
    clearTimeout: function (id) {
      timers.delete(id);
    },
    fire: function (ms) {
      for (const entry of Array.from(timers.entries())) {
        if (entry[1].ms === ms) {
          timers.delete(entry[0]);
          entry[1].fn();
        }
      }
    },
    count: function () {
      return timers.size;
    }
  };
}

function createFakeGame() {
  const calls = [];
  const state = { quality: 0, score: 0 };
  return {
    calls: calls,
    state: state,
    init: function () { calls.push('init'); },
    deinit: function () { calls.push('deinit'); },
    start: function (options) { calls.push(['start', options]); },
    pause: function () { calls.push('pause'); },
    resume: function () { calls.push('resume'); },
    stop: function () { calls.push('stop'); },
    render: function (dt) { calls.push(['render', dt]); },
    playerClick: function (x, y) { calls.push(['click', x, y]); },
    playerKeyUp: function (code) { calls.push(['key', code]); },
    viewSizeUpdate: function (w, h) { calls.push(['size', w, h]); },
    calcQuality: function () { return state.quality; }
  };
}

function createController() {
  const backend = new MemoryBackend();
  const storage = new Storage({ backend: backend });
  const stats = new StatsManager({ storage: storage });
  const bus = new EventBus();
  const raf = createRaf();
  const timers = createTimers();
  const game = createFakeGame();
  const registry = {
    getInstance: function () { return game; },
    unload: function () {
      game.calls.push('unload');
      return Promise.resolve();
    }
  };
  let clock = 1000000;
  let hidden = false;
  const controller = new RoundController({
    stats: stats,
    registry: registry,
    bus: bus,
    logger: null,
    now: function () { return clock; },
    requestAnimationFrame: raf.raf,
    cancelAnimationFrame: raf.caf,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    isDocumentHidden: function () { return hidden; },
    generateRoundId: (function () {
      let n = 0;
      return function () { n += 1; return 'round-' + n; };
    })()
  });
  return {
    controller: controller,
    stats: stats,
    storage: storage,
    bus: bus,
    raf: raf,
    timers: timers,
    game: game,
    setClock: function (value) { clock = value; },
    setHidden: function (value) { hidden = value; }
  };
}

test('RoundController: старт раунда создаёт roundState и вызывает start(options)', function () {
  const ctx = createController();
  const options = [{ code: 'speed', value: 'Быстро' }];
  assert.equal(ctx.controller.start('stars', options), true);
  assert.equal(ctx.controller.state, 'running');
  const round = ctx.stats.getRound('stars');
  assert.equal(round.roundId, 'round-1');
  assert.equal(round.isFinished, false);
  assert.equal(round.duration, 0);
  assert.deepEqual(ctx.game.calls[0], ['start', options]);
  assert.equal(ctx.raf.pendingCount(), 1);
  // Повторный старт игнорируется.
  assert.equal(ctx.controller.start('stars', []), false);
});

test('RoundController: активное время накапливается по deltaTime, duration обновляется раз в секунду', function () {
  const ctx = createController();
  ctx.controller.start('stars', []);
  ctx.raf.step(1000); // первый кадр — отсчёт delta начинается
  ctx.raf.step(1100);
  assert.equal(ctx.controller.getSnapshot().duration, 0);
  ctx.raf.step(2000);
  assert.equal(ctx.controller.getSnapshot().duration, 1);
  assert.equal(ctx.stats.getRound('stars').duration, 1);
  ctx.raf.step(3000);
  assert.equal(ctx.controller.getSnapshot().duration, 2);
  // render получает реальный delta.
  const renders = ctx.game.calls.filter(function (call) { return call[0] === 'render'; });
  assert.equal(renders[1][1], 100);
  assert.equal(renders[2][1], 900);
});

test('RoundController: запись при тике таймера не чаще раза в 5 секунд', function () {
  const ctx = createController();
  let writes = 0;
  const originalSet = ctx.storage.setItem.bind(ctx.storage);
  ctx.storage.setItem = function (name, value) {
    if (name === 'roundState:stars') {
      writes += 1;
    }
    return originalSet(name, value);
  };
  ctx.controller.start('stars', []);
  ctx.setClock(1000000);
  ctx.raf.step(1000);
  for (let second = 1; second <= 12; second += 1) {
    ctx.setClock(1000000 + second * 1000);
    ctx.raf.step(1000 + second * 1000);
  }
  // Старт записал 1 раз; за 12 секунд тики записали не больше 2 раз.
  assert.ok(writes >= 2 && writes <= 3, 'writes=' + writes);
  assert.equal(ctx.stats.getRound('stars').duration, 12);
});

test('RoundController: пауза останавливает время и render, resume продолжает', function () {
  const ctx = createController();
  ctx.controller.start('stars', []);
  ctx.raf.step(1000);
  ctx.raf.step(2000);
  ctx.raf.step(3000);
  assert.equal(ctx.controller.getSnapshot().duration, 2);
  assert.equal(ctx.controller.pause(), true);
  assert.equal(ctx.controller.state, 'paused');
  assert.equal(ctx.raf.pendingCount(), 0);
  assert.ok(ctx.game.calls.indexOf('pause') !== -1);
  // Время на паузе не растёт.
  ctx.raf.step(20000);
  assert.equal(ctx.controller.getSnapshot().duration, 2);
  assert.equal(ctx.controller.resume(), true);
  assert.equal(ctx.controller.state, 'running');
  // После возобновления отсчёт идёт с нового кадра, скачок не учитывается.
  ctx.raf.step(20000);
  ctx.raf.step(20500);
  ctx.raf.step(21000);
  assert.equal(ctx.controller.getSnapshot().duration, 3);
  // Игра тоже получила сигнал возобновления (без него движок остался бы на паузе).
  assert.equal(ctx.game.calls.filter(function (call) { return call === 'pause'; }).length, 1);
  assert.equal(ctx.game.calls.filter(function (call) { return call === 'resume'; }).length, 1);
});

test('RoundController: подтверждение прерывания — пауза, «Нет» продолжает, «Да» фиксирует прерывание', function () {
  const ctx = createController();
  const events = [];
  ctx.bus.on('round:confirm', function (payload) { events.push(['confirm', payload.source]); });
  ctx.bus.on('round:exited', function (payload) { events.push(['exited', payload.reason]); });
  ctx.controller.start('stars', []);
  ctx.raf.step(1000);
  ctx.raf.step(2000);
  ctx.raf.step(3000);
  ctx.raf.step(4000);
  assert.equal(ctx.controller.requestAbort('escape'), true);
  assert.equal(ctx.controller.state, 'confirm');
  assert.equal(ctx.raf.pendingCount(), 0);
  assert.deepEqual(events[0], ['confirm', 'escape']);

  // «Нет» — продолжаем.
  assert.equal(ctx.controller.cancelAbort(), true);
  assert.equal(ctx.controller.state, 'running');
  assert.equal(ctx.game.calls.filter(function (call) { return call === 'resume'; }).length, 1);
  ctx.raf.step(4000);
  ctx.raf.step(5000);
  ctx.raf.step(6000);
  assert.equal(ctx.controller.getSnapshot().duration, 5);

  // «Да» — прерываем.
  assert.equal(ctx.controller.requestAbort('back'), true);
  assert.equal(ctx.controller.confirmAbort(), true);
  assert.equal(ctx.controller.state, 'idle');
  const stat = ctx.stats.getStat('stars');
  assert.equal(stat.rounds, 1);
  assert.equal(stat.finished, 0);
  assert.equal(stat.durationAll, 5);
  assert.equal(stat.scoreAllRounds, 0);
  assert.equal(stat.qualityAllRounds, 0);
  const round = ctx.stats.getRound('stars');
  assert.equal(round.isFinished, false);
  assert.equal(round.finishedAt, null);
  assert.equal(round.quality, 0);
  assert.deepEqual(events[events.length - 1], ['exited', 'aborted']);
  assert.ok(ctx.game.calls.indexOf('stop') !== -1);
});

test('RoundController: нормальное завершение, outro 2 секунды и переход к статистике', function () {
  const ctx = createController();
  const events = [];
  ctx.bus.on('round:outro', function () { events.push('outro'); });
  ctx.bus.on('round:exited', function (payload) { events.push('exited:' + payload.reason); });
  ctx.game.state.quality = 75;
  ctx.controller.start('stars', []);
  ctx.controller.setScore(9);
  ctx.raf.step(1000);
  for (let ts = 2000; ts <= 11000; ts += 500) {
    ctx.raf.step(ts);
  }
  assert.equal(ctx.controller.finish(), true);
  assert.equal(ctx.controller.state, 'outro');
  assert.deepEqual(events, ['outro']);
  // Во время outro навигация/пауза/повторное завершение игнорируются.
  assert.equal(ctx.controller.requestAbort('back'), false);
  assert.equal(ctx.controller.pause(), false);
  assert.equal(ctx.controller.finish(), false);
  assert.equal(ctx.raf.pendingCount(), 0);
  // Outro ещё не завершён.
  assert.equal(ctx.stats.getRound('stars').isFinished, true);
  assert.equal(ctx.stats.getRound('stars').quality, 75);
  const stat = ctx.stats.getStat('stars');
  assert.equal(stat.finished, 1);
  assert.equal(stat.qualityFinishedRounds, 75);
  assert.equal(stat.durationFinished, 10);
  assert.equal(stat.scoreAllFinished, 9);
  // Через 2 секунды — stop, deinit (unload), событие выхода.
  assert.equal(ctx.timers.count(), 1);
  ctx.timers.fire(2000);
  assert.deepEqual(events, ['outro', 'exited:finished']);
  assert.equal(ctx.controller.state, 'idle');
  assert.ok(ctx.game.calls.indexOf('stop') !== -1);
  assert.ok(ctx.game.calls.indexOf('unload') !== -1);
  assert.equal(ctx.timers.count(), 0);
});

test('RoundController: visibilitychange ставит на паузу без модалки и возобновляет при возврате', function () {
  const ctx = createController();
  ctx.controller.start('stars', []);
  ctx.raf.step(1000);
  ctx.raf.step(2000);
  ctx.raf.step(3000);
  ctx.setHidden(true);
  ctx.controller.handleVisibilityChange(true);
  assert.equal(ctx.controller.state, 'paused');
  assert.equal(ctx.raf.pendingCount(), 0);
  ctx.raf.step(30000);
  assert.equal(ctx.controller.getSnapshot().duration, 2);
  ctx.setHidden(false);
  ctx.controller.handleVisibilityChange(false);
  assert.equal(ctx.controller.state, 'running');
  ctx.raf.step(30000);
  ctx.raf.step(30500);
  ctx.raf.step(31000);
  assert.equal(ctx.controller.getSnapshot().duration, 3);
  // Если открыта модалка подтверждения, возврат вкладки не возобновляет игру.
  ctx.setHidden(true);
  ctx.controller.handleVisibilityChange(true);
  ctx.controller.requestAbort('back');
  assert.equal(ctx.controller.state, 'confirm');
  ctx.setHidden(false);
  ctx.controller.handleVisibilityChange(false);
  assert.equal(ctx.controller.state, 'confirm');
  // «Нет» при видимой вкладке возобновляет.
  ctx.controller.cancelAbort();
  assert.equal(ctx.controller.state, 'running');
});

test('RoundController: баллы фиксируются сразу, ввод передаётся только во время игры', function () {
  const ctx = createController();
  ctx.controller.start('stars', []);
  ctx.raf.step(1000);
  ctx.raf.step(2000);
  ctx.controller.setScore(3);
  assert.equal(ctx.stats.getRound('stars').score, 3);
  assert.equal(ctx.stats.getStat('stars').scoreAllRounds, 3);
  ctx.controller.playerClick(0.5, 0.5);
  ctx.controller.playerKeyUp('Space');
  ctx.controller.viewSizeUpdate(800, 600);
  assert.deepEqual(ctx.game.calls.filter(function (call) {
    return Array.isArray(call) && (call[0] === 'click' || call[0] === 'key' || call[0] === 'size');
  }), [
    ['click', 0.5, 0.5],
    ['key', 'Space'],
    ['size', 800, 600]
  ]);
  ctx.controller.pause();
  const before = ctx.game.calls.length;
  ctx.controller.playerClick(0.1, 0.1);
  ctx.controller.playerKeyUp('Space');
  assert.equal(ctx.game.calls.length, before);
});

test('RoundController: большой скачок deltaTime после простоя ограничивается', function () {
  const ctx = createController();
  ctx.controller.start('stars', []);
  ctx.raf.step(1000);
  ctx.raf.step(61000);
  assert.equal(ctx.controller.getSnapshot().duration, 1);
});
