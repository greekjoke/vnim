'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Router, parseHash, buildHash, parentRoute } = require('../js/vnim/Router.js');
const { GameRegistry, validateDescriptor, normalizeDescriptor } = require('../js/vnim/GameRegistry.js');

function fakeLocation(hash) {
  return {
    hash: hash || '',
    history: [],
    _history: null
  };
}

function createRouter(initialHash) {
  const location = { hash: initialHash || '' };
  const calls = [];
  const history = {
    state: null,
    replaced: [],
    pushed: [],
    replaceState: function (state, title, hash) {
      history.state = state;
      location.hash = hash;
      history.replaced.push(hash);
    },
    pushState: function (state, title, hash) {
      history.state = state;
      location.hash = hash;
      history.pushed.push(hash);
    }
  };
  const router = new Router({
    location: location,
    history: history,
    onRouteChange: function (route, meta) { calls.push({ route: route, meta: meta }); }
  });
  return { router: router, location: location, history: history, calls: calls };
}

test('Router: разбор и сборка хешей', function () {
  assert.deepEqual(parseHash(''), { name: 'main', gameId: null, screen: null, hash: '#main-menu' });
  assert.equal(parseHash('#main-menu').name, 'main');
  assert.equal(parseHash('#stats').name, 'summary');
  assert.equal(parseHash('#stars').name, 'game');
  assert.equal(parseHash('#stars/settings').name, 'settings');
  assert.equal(parseHash('#stars/stats').name, 'stats');
  assert.equal(parseHash('#stars/table').name, 'table');
  assert.equal(parseHash('#unknown/deep/x').name, 'main');
  assert.equal(parseHash('#stars/unknown').name, 'main');
  assert.equal(buildHash({ name: 'game', gameId: 'stars' }), '#stars');
  assert.equal(buildHash({ name: 'settings', gameId: 'stars' }), '#stars/settings');
  assert.equal(buildHash({ name: 'summary' }), '#stats');
  assert.equal(parentRoute(parseHash('#stars/settings')).hash, '#stars');
  assert.equal(parentRoute(parseHash('#stars')).hash, '#main-menu');
  assert.equal(parentRoute(parseHash('#stats')).hash, '#main-menu');
  assert.equal(parentRoute(parseHash('#main-menu')), null);
});

test('Router: старт с неизвестным хешем ведёт в главное меню', function () {
  const ctx = createRouter('#bad/hash/x');
  const route = ctx.router.start();
  assert.equal(route.name, 'main');
  assert.equal(ctx.location.hash, '#main-menu');
  // Старт добавляет запись-«страж» для перехвата браузерной кнопки «Назад».
  assert.equal(ctx.history.pushed.length, 1);
  assert.equal(ctx.history.state.__vnim, true);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].meta.initial, true);
});

test('Router: переходы используют replaceState и вызывают обработчик', function () {
  const ctx = createRouter('');
  ctx.router.start();
  ctx.router.navigate('#stars');
  assert.equal(ctx.router.current.name, 'game');
  assert.equal(ctx.location.hash, '#stars');
  ctx.router.navigate('#stars/settings');
  assert.equal(ctx.router.current.name, 'settings');
  assert.equal(ctx.location.hash, '#stars/settings');
  assert.deepEqual(ctx.history.replaced, ['#main-menu', '#stars', '#stars/settings']);
});

test('Router: goBack поднимается по дереву и игнорируется в главном меню', function () {
  const ctx = createRouter('#stars/table');
  ctx.router.start();
  assert.equal(ctx.router.goBack(), true);
  assert.equal(ctx.router.current.hash, '#stars');
  assert.equal(ctx.router.goBack(), true);
  assert.equal(ctx.router.current.hash, '#main-menu');
  assert.equal(ctx.router.goBack(), false);
  assert.equal(ctx.location.hash, '#main-menu');
});

test('Router: guard блокирует навигацию и popstate восстанавливает хеш', function () {
  const ctx = createRouter('#stars/table');
  ctx.router.start();
  ctx.router.setGuard(function () { return true; });
  assert.equal(ctx.router.goBack(), false);
  assert.equal(ctx.router.current.hash, '#stars/table');
  ctx.location.hash = '#main-menu';
  // Настоящее «Назад»: запись истории принадлежит приложению.
  ctx.router.handlePopState({ state: { __vnim: true, hash: '#stars/table' } });
  assert.equal(ctx.router.current.hash, '#stars/table');
  assert.equal(ctx.location.hash, '#stars/table');
});

test('Router: внешнее изменение хеша (hashchange) открывает маршрут и подчиняется guard', function () {
  const ctx = createRouter('#main-menu');
  ctx.router.start();
  ctx.location.hash = '#stars/settings';
  ctx.router.handleHashChange();
  assert.equal(ctx.router.current.name, 'settings');
  assert.equal(ctx.router.current.gameId, 'stars');
  assert.equal(ctx.calls[ctx.calls.length - 1].route.hash, '#stars/settings');
  // Во время раунда guard блокирует внешний переход и возвращает исходный хеш.
  ctx.router.setGuard(function () { return true; });
  ctx.location.hash = '#main-menu';
  ctx.router.handleHashChange();
  assert.equal(ctx.router.current.hash, '#stars/settings');
  assert.equal(ctx.location.hash, '#stars/settings');
  // Изменение на тот же маршрут не вызывает повторную обработку.
  const callsBefore = ctx.calls.length;
  ctx.router.handleHashChange();
  assert.equal(ctx.calls.length, callsBefore);
});

test('Router: popstate с чужим state — внешний переход, с state приложения — браузерное «Назад»', function () {
  const ctx = createRouter('#stars/table');
  ctx.router.start();
  // Chrome при изменении location.hash присылает popstate с state=null:
  // это переход на новый маршрут, а не «Назад».
  ctx.location.hash = '#stars/settings';
  ctx.router.handlePopState({ state: null });
  assert.equal(ctx.router.current.hash, '#stars/settings');
  assert.equal(ctx.location.hash, '#stars/settings');
  // Браузерная кнопка «Назад» присылает state нашей записи: подъём к родителю.
  ctx.router.handlePopState({ state: { __vnim: true, hash: '#stars/settings' } });
  assert.equal(ctx.router.current.hash, '#stars');
  ctx.router.handlePopState({ state: { __vnim: true, hash: '#stars' } });
  assert.equal(ctx.router.current.hash, '#main-menu');
  // В главном меню «Назад» игнорируется.
  ctx.router.handlePopState({ state: { __vnim: true, hash: '#main-menu' } });
  assert.equal(ctx.router.current.hash, '#main-menu');
});

test('GameRegistry: валидация описателя', function () {
  assert.deepEqual(validateDescriptor('stars', {
    gameId: 'stars', title: 'Игра', description: 'd', styles: true, options: [], custom: {}
  }), []);
  assert.ok(validateDescriptor('stars', { gameId: 'other', title: 'x' }).length > 0);
  assert.ok(validateDescriptor('stars', { gameId: 'stars', title: '' }).length > 0);
  assert.ok(validateDescriptor('stars', { gameId: 'stars', title: 'x', options: [{ code: 'a', type: 'nope' }] }).length > 0);
  assert.ok(validateDescriptor('stars', { gameId: 'stars', title: 'x', options: [{ code: 'a', type: 'range', range: [2, 1] }] }).length > 0);
  const normalized = normalizeDescriptor('stars', { gameId: 'stars', title: '  Игра  ' });
  assert.equal(normalized.title, 'Игра');
  assert.equal(normalized.styles, false);
  assert.deepEqual(normalized.options, []);
});

function createRegistry(behavior) {
  const loadedScripts = [];
  const loadedStyles = [];
  const removed = [];
  const logger = { info: function () {}, warn: function () {}, error: function () {} };
  const resources = {
    loadScript: async function (url) {
      if (behavior && behavior.failScript) {
        throw new Error('fail ' + url);
      }
      loadedScripts.push(url);
    },
    loadStyle: async function (url) {
      if (behavior && behavior.failStyle) {
        throw new Error('fail ' + url);
      }
      loadedStyles.push(url);
    },
    remove: function (url) { removed.push(url); }
  };
  const registry = new GameRegistry({ logger: logger, resources: resources });
  return {
    registry: registry,
    loadedScripts: loadedScripts,
    loadedStyles: loadedStyles,
    removed: removed,
    logger: logger
  };
}

test('GameRegistry: регистрация сохраняет порядок и игнорирует дубликаты', function () {
  const ctx = createRegistry();
  assert.equal(ctx.registry.join('b', { gameId: 'b', title: 'B' }), true);
  assert.equal(ctx.registry.join('a', { gameId: 'a', title: 'A' }), true);
  assert.equal(ctx.registry.join('a', { gameId: 'a', title: 'A2' }), false);
  assert.deepEqual(ctx.registry.list().map(function (g) { return g.gameId; }), ['b', 'a']);
  assert.equal(ctx.registry.join('bad id!', { gameId: 'bad id!', title: 'X' }), false);
});

test('GameRegistry: загрузка и выгрузка игры, фабрика регистрируется', async function () {
  const ctx = createRegistry();
  const events = [];
  const previous = global.VNIM;
  global.VNIM = global.VNIM || {};
  global.VNIM.gameFactories = {};
  try {
    global.VNIM.gameFactories.stars = function (host) {
      return {
        host: host,
        init: async function () { events.push('init'); },
        deinit: async function () { events.push('deinit'); }
      };
    };
    ctx.registry.join('stars', { gameId: 'stars', title: 'Stars', styles: true, custom: {} });
    const host = { name: 'host' };
    ctx.registry.setHost(host);
    const instance = await ctx.registry.load('stars');
    assert.equal(instance.host, host);
    assert.deepEqual(ctx.loadedStyles, ['css/games/stars.css']);
    assert.deepEqual(ctx.loadedScripts, ['js/games/stars.js']);
    assert.deepEqual(events, ['init']);
    assert.equal(ctx.registry.isLoaded('stars'), true);
    // Повторная загрузка возвращает тот же экземпляр.
    const again = await ctx.registry.load('stars');
    assert.equal(again, instance);
    await ctx.registry.unload('stars');
    assert.deepEqual(events, ['init', 'deinit']);
    assert.equal(ctx.registry.isLoaded('stars'), false);
    assert.ok(ctx.removed.indexOf('css/games/stars.css') !== -1);
    assert.ok(ctx.removed.indexOf('js/games/stars.js') !== -1);
  } finally {
    global.VNIM = previous;
  }
});

test('GameRegistry: ошибка загрузки игры не ломает остальные', async function () {
  const ctx = createRegistry({ failScript: true });
  const previous = global.VNIM;
  global.VNIM = global.VNIM || {};
  global.VNIM.gameFactories = {};
  try {
    ctx.registry.join('broken', { gameId: 'broken', title: 'Broken', styles: true, custom: {} });
    ctx.registry.join('fine', { gameId: 'fine', title: 'Fine', custom: {} });
    const broken = await ctx.registry.load('broken');
    assert.equal(broken, null);
    assert.equal(ctx.registry.has('broken'), false);
    assert.deepEqual(ctx.registry.list().map(function (g) { return g.gameId; }), ['fine']);
    assert.ok(ctx.removed.indexOf('css/games/broken.css') !== -1);
  } finally {
    global.VNIM = previous;
  }
});

test('GameRegistry: скрипт без фабрики считается ошибкой', async function () {
  const ctx = createRegistry();
  const previous = global.VNIM;
  global.VNIM = global.VNIM || {};
  global.VNIM.gameFactories = {};
  try {
    ctx.registry.join('nofactory', { gameId: 'nofactory', title: 'No factory', custom: {} });
    const result = await ctx.registry.load('nofactory');
    assert.equal(result, null);
    assert.equal(ctx.registry.has('nofactory'), false);
  } finally {
    global.VNIM = previous;
  }
});
