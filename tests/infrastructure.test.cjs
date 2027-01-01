'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Logger } = require('../js/vnim/Logger.js');
const { EventBus } = require('../js/vnim/EventBus.js');
const { Storage, MemoryBackend } = require('../js/vnim/Storage.js');
const { TabGuard } = require('../js/vnim/TabGuard.js');

function fakeLogger() {
  const calls = [];
  return {
    calls: calls,
    info: function () { calls.push(['info'].concat(Array.from(arguments))); },
    warn: function () { calls.push(['warn'].concat(Array.from(arguments))); },
    error: function () { calls.push(['error'].concat(Array.from(arguments))); }
  };
}

test('Logger пишет с префиксом и уровнем', function () {
  const sink = { info: function () {}, warn: function () {}, error: function () {} };
  const seen = [];
  for (const level of ['info', 'warn', 'error']) {
    sink[level] = function () {
      seen.push([level].concat(Array.from(arguments)));
    };
  }
  const logger = new Logger('[test]', sink);
  logger.info('a', 1);
  logger.warn('b');
  logger.error('c');
  assert.deepEqual(seen, [
    ['info', '[test]', 'a', 1],
    ['warn', '[test]', 'b'],
    ['error', '[test]', 'c']
  ]);
});

test('EventBus: подписка, отписка, ошибки обработчиков не ломают шину', function () {
  const logger = fakeLogger();
  const bus = new EventBus(logger);
  const seen = [];
  const off = bus.on('x', function (value) { seen.push(value); });
  bus.on('x', function () { throw new Error('boom'); });
  bus.emit('x', 1);
  assert.deepEqual(seen, [1]);
  assert.equal(logger.calls[0][0], 'error');
  off();
  bus.emit('x', 2);
  assert.deepEqual(seen, [1]);
});

test('Storage: сохранение, чтение, удаление и повреждённые данные', function () {
  const logger = fakeLogger();
  const backend = new MemoryBackend();
  const storage = new Storage({ backend: backend, logger: logger, prefix: 'p:' });
  assert.equal(storage.isPersistent, true);
  storage.setItem('k', { a: 1 });
  assert.deepEqual(storage.getItem('k'), { a: 1 });
  assert.equal(backend.getItem('p:k'), '{"a":1}');
  backend.setItem('p:bad', '{oops');
  assert.equal(storage.getItem('bad'), null);
  assert.equal(backend.getItem('p:bad'), null);
  assert.ok(logger.calls.some(function (call) { return call[0] === 'warn'; }));
  storage.removeItem('k');
  assert.equal(storage.getItem('k'), null);
});

test('Storage: без localStorage используется резерв в памяти', function () {
  const logger = fakeLogger();
  const previous = global.localStorage;
  try {
    Object.defineProperty(global, 'localStorage', {
      configurable: true,
      get: function () { throw new Error('SecurityError'); }
    });
    const storage = new Storage({ logger: logger });
    assert.equal(storage.isPersistent, false);
    storage.setItem('k', { v: 2 });
    assert.deepEqual(storage.getItem('k'), { v: 2 });
    assert.ok(logger.calls.some(function (call) { return call[0] === 'warn'; }));
  } finally {
    if (previous === undefined) {
      delete global.localStorage;
    } else {
      Object.defineProperty(global, 'localStorage', { configurable: true, writable: true, value: previous });
    }
  }
});

function createSharedBus() {
  const channels = [];
  return {
    factory: function () {
      const channel = {
        onmessage: null,
        closed: false,
        postMessage: function (data) {
          for (const other of channels) {
            if (other !== channel && !other.closed && typeof other.onmessage === 'function') {
              other.onmessage({ data: JSON.parse(JSON.stringify(data)) });
            }
          }
        },
        close: function () { channel.closed = true; }
      };
      channels.push(channel);
      return channel;
    }
  };
}

function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

test('TabGuard: первая вкладка активна, вторая заблокирована', async function () {
  const logger = fakeLogger();
  const backend = new MemoryBackend();
  const bus = createSharedBus();
  const options = {
    logger: logger,
    storage: new Storage({ backend: backend }),
    channelFactory: bus.factory,
    heartbeatMs: 30,
    timeoutMs: 500,
    probeMs: 15,
    claimWaitMs: 10,
    retryMs: 30
  };
  const first = new TabGuard(options);
  const second = new TabGuard(Object.assign({}, options, { storage: new Storage({ backend: backend }) }));
  assert.equal(await first.start(), true);
  assert.equal(await second.start(), false);
  assert.equal(first.isPrimary, true);
  assert.equal(second.isPrimary, false);
  first.stop();
  second.stop();
});

test('TabGuard: после остановки первой вкладки вторая становится активной', async function () {
  const logger = fakeLogger();
  const backend = new MemoryBackend();
  const bus = createSharedBus();
  const options = {
    logger: logger,
    storage: new Storage({ backend: backend }),
    channelFactory: bus.factory,
    heartbeatMs: 30,
    timeoutMs: 300,
    probeMs: 15,
    claimWaitMs: 10,
    retryMs: 25
  };
  const first = new TabGuard(options);
  const second = new TabGuard(Object.assign({}, options, { storage: new Storage({ backend: backend }) }));
  let activated = 0;
  second.on('activated', function () { activated += 1; });
  await first.start();
  await second.start();
  assert.equal(second.isPrimary, false);
  first.stop();
  await wait(120);
  assert.equal(second.isPrimary, true);
  assert.equal(activated, 1);
  second.stop();
});

test('TabGuard: устаревшая блокировка первой вкладки перехватывается', async function () {
  const logger = fakeLogger();
  const backend = new MemoryBackend();
  const bus = createSharedBus();
  const options = {
    logger: logger,
    storage: new Storage({ backend: backend }),
    channelFactory: bus.factory,
    heartbeatMs: 30,
    timeoutMs: 200,
    probeMs: 15,
    claimWaitMs: 10,
    retryMs: 25
  };
  const first = new TabGuard(options);
  const second = new TabGuard(Object.assign({}, options, { storage: new Storage({ backend: backend }) }));
  await first.start();
  await second.start();
  assert.equal(second.isPrimary, false);
  // Имитируем крах первой вкладки: heartbeat перестаёт обновляться.
  first._stopPrimaryLoops();
  first.channel.close();
  first.isPrimary = false;
  await wait(320);
  assert.equal(second.isPrimary, true);
  second.stop();
});

test('TabGuard: без BroadcastChannel и localStorage работает без блокировки', async function () {
  const logger = fakeLogger();
  const guard = new TabGuard({
    logger: logger,
    storage: new Storage({ backend: new MemoryBackend(), persistent: false }),
    channelFactory: function () { return null; }
  });
  assert.equal(await guard.start(), true);
  assert.ok(logger.calls.some(function (call) { return call[0] === 'warn'; }));
  guard.stop();
});
