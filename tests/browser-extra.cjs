'use strict';

/*
 * Дополнительные браузерные проверки: отсутствие localStorage, прямые ссылки,
 * мобильный вьюпорт, ресайз во время раунда и фактическая отрисовка звезды.
 * Запуск: node tests/browser-extra.cjs [путь-к-браузеру]
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const indexUrl = 'file:///' + path.join(root, 'index.html').replace(/\\/g, '/');

function findChrome() {
  if (process.argv[2]) {
    return process.argv[2];
  }
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.console = [];
  }

  async connect() {
    const self = this;
    this.ws = new WebSocket(this.wsUrl);
    await new Promise(function (resolve, reject) {
      self.ws.addEventListener('open', resolve, { once: true });
      self.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', function (event) {
      const message = JSON.parse(event.data);
      if (message.id && self.pending.has(message.id)) {
        const entry = self.pending.get(message.id);
        self.pending.delete(message.id);
        if (message.error) {
          entry.reject(new Error(JSON.stringify(message.error)));
        } else {
          entry.resolve(message.result);
        }
      } else if (message.method === 'Runtime.consoleAPICalled') {
        const text = (message.params.args || []).map(function (arg) {
          return arg.value !== undefined ? String(arg.value) : (arg.description || arg.type);
        }).join(' ');
        self.console.push({ type: message.params.type, text: text });
      } else if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails || {};
        self.console.push({
          type: 'exception',
          text: (details.exception && details.exception.description) || details.text || 'exception'
        });
      }
    });
  }

  send(method, params) {
    const self = this;
    const id = this.nextId += 1;
    return new Promise(function (resolve, reject) {
      self.pending.set(id, { resolve: resolve, reject: reject });
      self.ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression: expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result.exceptionDetails) {
      throw new Error('JS error: ' + JSON.stringify(result.exceptionDetails));
    }
    return result.result ? result.result.value : undefined;
  }

  close() {
    try {
      this.ws.close();
    } catch (error) {
      // уже закрыт
    }
  }
}

async function waitFor(cdp, expression, description, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 6000);
  let last = null;
  while (Date.now() < deadline) {
    last = await cdp.evaluate(expression);
    if (last) {
      return last;
    }
    await sleep(50);
  }
  throw new Error('Таймаут ожидания: ' + description + ' (последнее значение: ' + JSON.stringify(last) + ')');
}

async function launch() {
  const chrome = findChrome();
  if (!chrome) {
    throw new Error('Браузер не найден');
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vnim-extra-'));
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, '--window-size=900,700', 'about:blank'
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 15000;
  while (!fs.existsSync(portFile)) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('Chrome не запустился');
    }
    await sleep(50);
  }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = targets.find(function (t) { return t.type === 'page'; });
  return { child: child, profile: profile, wsUrl: page.webSocketDebuggerUrl, port: port };
}

async function main() {
  const results = [];
  function check(name, condition, detail) {
    results.push({ name: name, ok: !!condition });
    console.log((condition ? '  OK  ' : ' FAIL ') + name + (detail !== undefined ? ' — ' + detail : ''));
    if (!condition) {
      throw new Error('Проверка не пройдена: ' + name);
    }
  }

  // Сценарий А: localStorage недоступен — работаем в памяти.
  {
    const launched = await launch();
    const cdp = new Cdp(launched.wsUrl);
    try {
      await cdp.connect();
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: "Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { throw new Error('localStorage запрещён'); } });"
      });
      await cdp.send('Page.navigate', { url: indexUrl });
      await waitFor(cdp, '!!document.querySelector(".btn-game")', 'главное меню без localStorage');
      const storageState = JSON.parse(await cdp.evaluate('JSON.stringify({ persistent: VNIM.app.storage.isPersistent, backend: VNIM.app.storage.backend.constructor.name })'));
      check('Без localStorage: хранилище переключилось в память', storageState.persistent === false && storageState.backend === 'MemoryBackend', JSON.stringify(storageState));
      await cdp.evaluate('document.querySelector(".btn-game").click()');
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры без localStorage');
      await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
      await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'раунд без localStorage');
      await sleep(1100);
      await cdp.evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }))');
      await waitFor(cdp, 'VNIM.app.controller.state === "confirm"', 'подтверждение без localStorage');
      await cdp.evaluate('Array.from(document.querySelectorAll(".modal-actions button")).find(b => b.textContent === "Да").click()');
      await waitFor(cdp, 'location.hash === "#stars" && VNIM.app.controller.state === "idle"', 'возврат в меню без localStorage');
      const inMemory = JSON.parse(await cdp.evaluate('JSON.stringify({ rounds: VNIM.app.stats.getStat("stars").rounds, buttons: Array.from(document.querySelectorAll("#screen button")).map(b => b.textContent) })'));
      check('Без localStorage: раунд и статистика работают в памяти', inMemory.rounds === 1 && inMemory.buttons.indexOf('Статистика') !== -1, JSON.stringify(inMemory));
      const warnings = cdp.console.filter(function (entry) { return entry.type === 'warning' && entry.text.indexOf('localStorage') !== -1; });
      check('Без localStorage: в консоли есть предупреждение', warnings.length > 0, warnings.length + ' предупреждений');
      const errors = cdp.console.filter(function (entry) { return entry.type === 'error' || entry.type === 'exception'; });
      check('Без localStorage: нет необработанных ошибок', errors.length === 0, JSON.stringify(errors));
    } finally {
      cdp.close();
      launched.child.kill();
      await sleep(250);
      try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (error) { /* занят */ }
    }
  }

  // Сценарий Б: прямые ссылки, мобильный вьюпорт, ресайз и отрисовка.
  {
    const launched = await launch();
    const cdp = new Cdp(launched.wsUrl);
    try {
      await cdp.connect();
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 2, mobile: true });

      await cdp.send('Page.navigate', { url: indexUrl + '#unknown/deep/hash' });
      await waitFor(cdp, 'location.hash === "#main-menu" && !!document.querySelector(".menu-title")', 'неизвестный хеш → главное меню');
      check('Прямая ссылка: неизвестный хеш ведёт в главное меню', true);

      await cdp.send('Page.navigate', { url: indexUrl + '#stars/settings' });
      await waitFor(cdp, 'location.hash === "#stars/settings" && document.querySelectorAll("#screen select").length === 4', 'прямая ссылка на настройки');
      check('Прямая ссылка: #stars/settings открывает настройки игры', true);

      await cdp.send('Page.navigate', { url: indexUrl + '#stars/table' });
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'стол без раунда → меню игры');
      check('Прямая ссылка: #stars/table без раунда ведёт в меню игры', true);

      await cdp.send('Page.navigate', { url: indexUrl + '#stars' });
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры на мобильном');
      await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
      await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'мобильный игровой стол');
      await sleep(300);
      const mobile = JSON.parse(await cdp.evaluate('JSON.stringify({ canvas: { w: document.getElementById("stars-canvas").width, h: document.getElementById("stars-canvas").height }, stage: { w: document.getElementById("game-stage").clientWidth, h: document.getElementById("game-stage").clientHeight }, btn: document.querySelector(".stars-click-btn").getBoundingClientRect(), overflowX: document.documentElement.scrollWidth > window.innerWidth })'));
      check('Мобильный вьюпорт: canvas заполняет сцену, кнопка «Клик» видима, горизонтальной прокрутки нет', mobile.canvas.w === mobile.stage.w * 2 && mobile.btn.width > 0 && mobile.btn.right <= 375 && mobile.overflowX === false, JSON.stringify({ stage: mobile.stage, canvas: mobile.canvas, btn: mobile.btn }));

      // Проверка фактической отрисовки звезды. При file:// браузер помечает canvas
      // как «загрязнённый» локальной картинкой (это нормально для отображения),
      // поэтому пиксели проверяем на векторном резерве, а загрузку SVG — отдельно.
      const svgState = JSON.parse(await cdp.evaluate('JSON.stringify({ imageReady: VNIM.app.controller.game.imageReady, src: VNIM.app.controller.game.image && VNIM.app.controller.game.image.src })'));
      check('Отрисовка: локальный SVG звезды загружен', svgState.imageReady === true && String(svgState.src).indexOf('media/stars/star.svg') !== -1, JSON.stringify(svgState));
      // Плавное появление/исчезновение: звезда в начале и в конце жизни прозрачна,
      // в середине жизни достигает пика «Контраст» (по умолчанию 0.5).
      const phasePixels = JSON.parse(await cdp.evaluate('(function () { var g = VNIM.app.controller.game; var e = g.engine; var size = g._stageSize(); var ctx = g.ctx; var dpr = g.canvas.width / size.width; var cx = Math.round((size.width / 2) * dpr); var cy = Math.round((size.height / 2) * dpr); var T = 60000; var result = {}; g.imageReady = false; e.nextSpawnAt = 1e12; function sample(name, fraction) { var bornAt = e.elapsedMs - T * fraction; e.stars = [{ id: 1, x: size.width / 2 - 20, y: size.height / 2 - 20, size: 40, rotation: 0, bornAt: bornAt, hideAt: bornAt + T, marked: false }]; g._draw(); var center = Array.from(ctx.getImageData(cx, cy, 1, 1).data); var corner = Array.from(ctx.getImageData(2, 2, 1, 1).data); result[name] = { center: center, corner: corner, diff: Math.abs(center[0] - corner[0]) + Math.abs(center[1] - corner[1]) + Math.abs(center[2] - corner[2]) }; } sample("start", 0); sample("middle", 0.5); sample("end", 1); g.imageReady = true; e.stars = []; g._draw(); return JSON.stringify(result); })()'));
      check('Отрисовка: звезда видна на canvas поверх фона в середине жизни', phasePixels.middle.diff > 10, JSON.stringify(phasePixels.middle));
      check('Отрисовка: в начале жизни звезда прозрачна (alpha = 0)', phasePixels.start.diff <= 1, JSON.stringify(phasePixels.start));
      check('Отрисовка: в конце жизни звезда снова прозрачна (alpha → 0)', phasePixels.end.diff <= 1, JSON.stringify(phasePixels.end));

      // Ресайз во время раунда.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 500, deviceScaleFactor: 1, mobile: false });
      await sleep(400);
      const afterResize = JSON.parse(await cdp.evaluate('JSON.stringify({ stage: { w: document.getElementById("game-stage").clientWidth, h: document.getElementById("game-stage").clientHeight }, canvas: { w: document.getElementById("stars-canvas").width, h: document.getElementById("stars-canvas").height }, engine: { w: VNIM.app.controller.game.engine.width, h: VNIM.app.controller.game.engine.height }, state: VNIM.app.controller.state })'));
      check('Ресайз во время раунда: canvas и движок адаптируются, раунд продолжается', afterResize.canvas.w === afterResize.stage.w && afterResize.engine.w === afterResize.stage.w && afterResize.state === 'running', JSON.stringify(afterResize));

      // Убираем звезду и завершаем раунд кнопкой «Клик» недоступна на desktop? Проверяем, что кнопка есть всегда.
      const hasClickButton = await cdp.evaluate('!!document.querySelector(".stars-click-btn")');
      check('Экранная кнопка «Клик» присутствует на игровом столе', hasClickButton === true);
      const errors = cdp.console.filter(function (entry) { return entry.type === 'error' || entry.type === 'exception'; });
      check('Дополнительный сценарий: нет необработанных ошибок', errors.length === 0, JSON.stringify(errors));
    } finally {
      cdp.close();
      launched.child.kill();
      await sleep(250);
      try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (error) { /* занят */ }
    }
  }

  // Сценарий В: браузерная кнопка «Назад», кнопка «Назад» на столе,
  // скрытие вкладки и контролы настроек range/bool.
  {
    const launched = await launch();
    const cdp = new Cdp(launched.wsUrl);
    try {
      await cdp.connect();
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');

      await cdp.send('Page.navigate', { url: indexUrl + '#stars' });
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры');
      await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Настройки").click()');
      await waitFor(cdp, 'location.hash === "#stars/settings" && document.querySelectorAll("#screen select").length === 4', 'настройки');

      async function browserBack() {
        const historyInfo = await cdp.send('Page.getNavigationHistory');
        const index = historyInfo.currentIndex;
        if (index <= 0) {
          throw new Error('Нет предыдущей записи истории');
        }
        await cdp.send('Page.navigateToHistoryEntry', { entryId: historyInfo.entries[index - 1].id });
        await sleep(350);
      }

      await browserBack();
      const afterBack1 = JSON.parse(await cdp.evaluate('JSON.stringify({ hash: location.hash, title: document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent, state: VNIM.app.controller.state })'));
      check('Браузерная «Назад»: из настроек в меню игры', afterBack1.hash === '#stars' && afterBack1.title === 'Считаем звёзды', JSON.stringify(afterBack1));

      await browserBack();
      const afterBack2 = JSON.parse(await cdp.evaluate('JSON.stringify({ hash: location.hash, title: document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent })'));
      check('Браузерная «Назад»: из меню игры в главное меню', afterBack2.hash === '#main-menu' && afterBack2.title === 'Тренажёр внимания', JSON.stringify(afterBack2));

      await browserBack();
      const afterBack3 = await cdp.evaluate('location.hash');
      check('Браузерная «Назад» в главном меню игнорируется', afterBack3 === '#main-menu', afterBack3);

      // Кнопка «Назад» на игровом столе.
      await cdp.evaluate('document.querySelector(".btn-game").click()');
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры для старта');
      await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
      await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'раунд');
      await sleep(200);
      await cdp.evaluate('document.getElementById("topbar-back").click()');
      await waitFor(cdp, 'VNIM.app.controller.state === "confirm" && !!document.querySelector(".modal")', 'подтверждение по кнопке «Назад»');
      const backConfirm = JSON.parse(await cdp.evaluate('JSON.stringify({ hash: location.hash, text: document.querySelector(".modal-text").textContent })'));
      check('Кнопка «Назад» на столе ставит на паузу и показывает подтверждение', backConfirm.hash === '#stars/table' && backConfirm.text === 'Вы хотите прервать игру?', JSON.stringify(backConfirm));
      await cdp.evaluate('Array.from(document.querySelectorAll(".modal-actions button")).find(b => b.textContent === "Нет").click()');
      await waitFor(cdp, 'VNIM.app.controller.state === "running"', 'продолжение после «Нет»');
      const resumed = JSON.parse(await cdp.evaluate('(function () { var c = VNIM.app.controller; var e = c.game.engine; var before = { duration: c.getSnapshot().duration, elapsedMs: e.elapsedMs, shown: e.shownFigures }; e.nextSpawnAt = e.elapsedMs; return JSON.stringify({ running: e.running, started: c.game.started, before: before }); })()'));
      check('«Нет» после кнопки «Назад» возвращает к игре и движок снова запущен', resumed.running === true && resumed.started === true, JSON.stringify(resumed));
      await sleep(1200);
      const afterResume = JSON.parse(await cdp.evaluate('(function () { var c = VNIM.app.controller; var e = c.game.engine; return JSON.stringify({ duration: c.getSnapshot().duration, elapsedMs: e.elapsedMs, shown: e.shownFigures, running: e.running, state: c.state }); })()'));
      check('После «Нет» идут таймер раунда и движок, звёзды снова появляются', afterResume.state === 'running' && afterResume.running === true && afterResume.duration > resumed.before.duration && afterResume.elapsedMs > resumed.before.elapsedMs && afterResume.shown > resumed.before.shown, JSON.stringify({ before: resumed.before, after: afterResume }));

      // Скрытие вкладки.
      await cdp.evaluate('(function () { Object.defineProperty(document, "hidden", { configurable: true, get: function () { return true; } }); document.dispatchEvent(new Event("visibilitychange")); })()');
      await waitFor(cdp, 'VNIM.app.controller.state === "paused"', 'пауза при скрытии вкладки');
      const pausedSnapshot = JSON.parse(await cdp.evaluate('JSON.stringify({ duration: VNIM.app.controller.getSnapshot().duration, elapsedMs: VNIM.app.controller.game.engine.elapsedMs, running: VNIM.app.controller.game.engine.running })'));
      await sleep(1100);
      const pausedLater = JSON.parse(await cdp.evaluate('JSON.stringify({ duration: VNIM.app.controller.getSnapshot().duration, elapsedMs: VNIM.app.controller.game.engine.elapsedMs })'));
      check('Скрытие вкладки: пауза без модалки, время раунда и движка не растёт', pausedLater.duration === pausedSnapshot.duration && pausedLater.elapsedMs === pausedSnapshot.elapsedMs && pausedSnapshot.running === false, JSON.stringify({ before: pausedSnapshot, after: pausedLater }));
      await cdp.evaluate('(function () { Object.defineProperty(document, "hidden", { configurable: true, get: function () { return false; } }); document.dispatchEvent(new Event("visibilitychange")); })()');
      await waitFor(cdp, 'VNIM.app.controller.state === "running"', 'возобновление при возврате на вкладку');
      const afterReturn = JSON.parse(await cdp.evaluate('(function () { var c = VNIM.app.controller; var e = c.game.engine; var before = { duration: c.getSnapshot().duration, elapsedMs: e.elapsedMs, shown: e.shownFigures }; e.nextSpawnAt = e.elapsedMs; return JSON.stringify({ running: e.running, started: c.game.started, before: before }); })()'));
      check('Возврат на вкладку возобновляет игру и движок', afterReturn.running === true && afterReturn.started === true, JSON.stringify(afterReturn));
      await sleep(1200);
      const afterReturnLater = JSON.parse(await cdp.evaluate('(function () { var c = VNIM.app.controller; var e = c.game.engine; return JSON.stringify({ duration: c.getSnapshot().duration, elapsedMs: e.elapsedMs, shown: e.shownFigures, running: e.running, state: c.state }); })()'));
      check('После возврата на вкладку идут таймер и движок, звёзды снова появляются', afterReturnLater.state === 'running' && afterReturnLater.running === true && afterReturnLater.duration > afterReturn.before.duration && afterReturnLater.elapsedMs > afterReturn.before.elapsedMs && afterReturnLater.shown > afterReturn.before.shown, JSON.stringify({ before: afterReturn.before, after: afterReturnLater }));

      // Контролы настроек range и bool.
      const controls = JSON.parse(await cdp.evaluate('(function () { var changed = []; VNIM.app.ui.showSettings({ desc: { title: "Тест", options: [ { code: "vol", title: "Громкость", type: "range", range: [0, 10], default: 5 }, { code: "sound", title: "Звук", type: "bool", default: false } ] }, values: [{ code: "vol", value: 5 }, { code: "sound", value: false }], onChange: function (code, value) { changed.push([code, value]); }, onBack: function () {} }); var range = document.querySelector("#screen input[type=range]"); var check = document.querySelector("#screen input[type=checkbox]"); range.value = "7"; range.dispatchEvent(new Event("input")); check.checked = true; check.dispatchEvent(new Event("change")); return JSON.stringify({ hasRange: !!range, hasBool: !!check, rangeValue: range.value, boolChecked: check.checked, changed: changed }); })()'));
      check('Настройки: контролы range и bool отрисованы и сообщают об изменениях', controls.hasRange && controls.hasBool && controls.changed.some(function (c) { return c[0] === 'vol' && c[1] === 7; }) && controls.changed.some(function (c) { return c[0] === 'sound' && c[1] === true; }), JSON.stringify(controls));
    } finally {
      cdp.close();
      launched.child.kill();
      await sleep(250);
      try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (error) { /* занят */ }
    }
  }

  // Сценарий Г: вторая вкладка после закрытия первой становится активной.
  {
    const launched = await launch();
    const first = new Cdp(launched.wsUrl);
    let second = null;
    try {
      await first.connect();
      await first.send('Runtime.enable');
      await first.send('Page.enable');
      await first.send('Page.navigate', { url: indexUrl });
      await waitFor(first, '!!document.querySelector(".btn-game") && !!VNIM.app.router', 'первая вкладка активна');
      const firstTargets = await (await fetch('http://127.0.0.1:' + launched.port + '/json/list')).json();
      const firstPage = firstTargets.find(function (t) { return t.type === 'page'; });
      const secondTarget = await (await fetch('http://127.0.0.1:' + launched.port + '/json/new?' + encodeURIComponent(indexUrl + '#stars'), { method: 'PUT' })).json();
      second = new Cdp(secondTarget.webSocketDebuggerUrl);
      await second.connect();
      await second.send('Runtime.enable');
      await waitFor(second, '!!document.querySelector(".blocked")', 'вторая вкладка заблокирована', 8000);
      check('Вторая вкладка до освобождения: сообщение и приложение не запущено', await second.evaluate('!!document.querySelector(".blocked") && !document.querySelector(".menu-title")') === true);
      // Закрываем первую вкладку — блокировка должна перейти ко второй.
      await fetch('http://127.0.0.1:' + launched.port + '/json/close/' + firstPage.id);
      await waitFor(second, '!document.querySelector(".blocked") && document.querySelector(".menu-title") && VNIM.app && VNIM.app.router', 'вторая вкладка стала активной', 10000);
      const secondState = JSON.parse(await second.evaluate('JSON.stringify({ blocked: !!document.querySelector(".blocked"), title: document.querySelector(".menu-title").textContent, hash: location.hash, primary: VNIM.app.tabGuard.isPrimary })'));
      check('После закрытия первой вкладки вторая становится активной и показывает приложение', secondState.blocked === false && secondState.primary === true && secondState.title === 'Считаем звёзды' && secondState.hash === '#stars', JSON.stringify(secondState));
    } finally {
      first.close();
      if (second) {
        second.close();
      }
      launched.child.kill();
      await sleep(250);
      try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (error) { /* занят */ }
    }
  }

  // Сценарий Д: отображение деталей последнего раунда в статистике игры
  // на завершённом раунде с ненулевыми значениями.
  {
    const launched = await launch();
    const cdp = new Cdp(launched.wsUrl);
    try {
      await cdp.connect();
      await cdp.send('Runtime.enable');
      await cdp.send('Page.enable');
      await cdp.send('Page.navigate', { url: indexUrl + '#stars' });
      await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры для сценария Д');
      await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
      await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'раунд для сценария Д');
      const shown = JSON.parse(await cdp.evaluate('(function () { var e = VNIM.app.controller.game.engine; e.nextSpawnAt = 1e12; e.stars = []; e.shownFigures = 0; e.clicks = 0; for (var i = 0; i < 3; i += 1) { e._spawnStar(); } var button = document.querySelector(".stars-click-btn"); for (var j = 0; j < 3; j += 1) { button.click(); } return JSON.stringify({ shownFigures: e.shownFigures, clicks: e.clicks, quality: e.quality(), score: VNIM.app.controller.getSnapshot().score }); })()'));
      check('Раунд с ненулевыми значениями: 3 фигуры и 3 клика дают качество 100%', shown.shownFigures === 3 && shown.clicks === 3 && shown.quality === 100 && shown.score === 3, JSON.stringify(shown));
      // Ускоряем завершение раунда.
      await cdp.evaluate('(function () { var e = VNIM.app.controller.game.engine; e.elapsedMs = e.settings.durationSeconds * 1000 - 250; })()');
      await waitFor(cdp, 'VNIM.app.controller.state === "outro" && !!document.querySelector(".outro")', 'outro после раунда с ненулевыми значениями', 3000);
      await waitFor(cdp, 'location.hash === "#stars/stats" && VNIM.app.controller.state === "idle" && !!document.querySelector(".stats-list")', 'статистика после outro', 4000);
      const stats = JSON.parse(await cdp.evaluate('(function () { var rows = {}; var lists = document.querySelectorAll("#screen .stats-list"); var list = lists[lists.length - 1]; var dt = list.querySelectorAll("dt"); var dd = list.querySelectorAll("dd"); for (var i = 0; i < dt.length; i += 1) { rows[dt[i].textContent] = dd[i].textContent; } var details = JSON.parse(localStorage.getItem("vnim:v1:roundDetails:stars")); var round = JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")); return JSON.stringify({ rows: rows, details: details, round: round }); })()'));
      check('Статистика игры: строки «Показано фигур», «Кликов», «Совпадение» с ненулевыми значениями', stats.rows['Показано фигур'] === '3' && stats.rows['Кликов'] === '3' && stats.rows['Совпадение'] === '100.0%' && stats.rows['Качество'] === '100.0%' && stats.rows['Баллы'] === '3', JSON.stringify(stats.rows));
      check('Детали завершённого раунда сохранены и совпадают с UI', stats.details.shownFigures === 3 && stats.details.clicks === 3 && stats.details.matchPercent === 100 && stats.round.isFinished === true && stats.round.quality === 100, JSON.stringify({ details: stats.details, round: stats.round }));
      const errors = cdp.console.filter(function (entry) { return entry.type === 'error' || entry.type === 'exception'; });
      check('Сценарий Д: нет необработанных ошибок', errors.length === 0, JSON.stringify(errors));
    } finally {
      cdp.close();
      launched.child.kill();
      await sleep(250);
      try { fs.rmSync(launched.profile, { recursive: true, force: true }); } catch (error) { /* занят */ }
    }
  }

  console.log('\nВсего проверок: ' + results.length + ', пройдено: ' + results.length);
}

main().catch(function (error) {
  console.error('\nEXTRA FAILED: ' + error.message);
  process.exitCode = 1;
});
