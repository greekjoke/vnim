'use strict';

/*
 * Браузерный smoke-тест приложения «Тренажёр внимания».
 * Запуск: node tests/browser-smoke.cjs [путь-к-браузеру]
 * Требуется установленный Chrome/Edge. Тест открывает index.html по file://
 * и проходит сценарий через Chrome DevTools Protocol.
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
    this.events = [];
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
      } else if (message.method) {
        self.events.push(message);
        if (message.method === 'Runtime.consoleAPICalled') {
          const type = message.params.type;
          const text = (message.params.args || []).map(function (arg) {
            return arg.value !== undefined ? String(arg.value) : (arg.description || arg.type);
          }).join(' ');
          self.console.push({ type: type, text: text });
        } else if (message.method === 'Runtime.exceptionThrown') {
          const details = message.params.exceptionDetails || {};
          self.console.push({
            type: 'exception',
            text: (details.exception && details.exception.description) || details.text || 'exception'
          });
        }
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
    throw new Error('Браузер не найден — передайте путь к chrome.exe аргументом');
  }
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'vnim-smoke-'));
  const child = spawn(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--user-data-dir=' + profile,
    '--window-size=900,700',
    'about:blank'
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 15000;
  while (!fs.existsSync(portFile)) {
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('Chrome не записал DevToolsActivePort');
    }
    await sleep(50);
  }
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = targets.find(function (t) { return t.type === 'page'; });
  return { child: child, profile: profile, wsUrl: page.webSocketDebuggerUrl, port: port };
}

async function main() {
  const launched = await launch();
  const cdp = new Cdp(launched.wsUrl);
  const results = [];
  function check(name, condition, detail) {
    results.push({ name: name, ok: !!condition, detail: detail });
    console.log((condition ? '  OK  ' : ' FAIL ') + name + (detail !== undefined ? ' — ' + detail : ''));
    if (!condition) {
      throw new Error('Проверка не пройдена: ' + name + (detail !== undefined ? ' (' + detail + ')' : ''));
    }
  }

  try {
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Page.navigate', { url: indexUrl });

    // 1. Главное меню.
    await waitFor(cdp, "document.querySelector('.menu-title') && document.querySelector('.menu-title').textContent === 'Тренажёр внимания'", 'главное меню');
    await waitFor(cdp, '!!document.querySelector(".btn-game")', 'кнопка игры');
    const mainState = await cdp.evaluate('JSON.stringify({ title: document.querySelector(".menu-title").textContent, buttons: Array.from(document.querySelectorAll("#screen button")).map(b => b.textContent), hash: location.hash })');
    const main = JSON.parse(mainState);
    check('Главное меню: заголовок и список игр', main.title === 'Тренажёр внимания' && main.buttons.indexOf('Считаем звёзды') !== -1, JSON.stringify(main));
    check('Главное меню: кнопка «Статистика» скрыта без статистики', main.buttons.indexOf('Статистика') === -1);
    check('Главное меню: хеш #main-menu', main.hash === '#main-menu', main.hash);

    // 2. Меню игры.
    await cdp.evaluate('document.querySelector(".btn-game").click()');
    await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры');
    const gameButtons = JSON.parse(await cdp.evaluate('JSON.stringify(Array.from(document.querySelectorAll("#screen button")).map(b => b.textContent))'));
    check('Меню игры: кнопки Старт/Настройки/Назад', ['Старт', 'Настройки', 'Назад'].every(function (b) { return gameButtons.indexOf(b) !== -1; }), JSON.stringify(gameButtons));
    check('Меню игры: кнопка «Статистика» скрыта', gameButtons.indexOf('Статистика') === -1);

    // 3. Настройки.
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Настройки").click()');
    await waitFor(cdp, 'location.hash === "#stars/settings" && document.querySelectorAll("#screen select").length === 4', 'меню настроек');
    const settingsState = JSON.parse(await cdp.evaluate('JSON.stringify({ values: Array.from(document.querySelectorAll("#screen select")).map(s => s.value), titles: Array.from(document.querySelectorAll(".option-title")).map(t => t.textContent) })'));
    check('Настройки: 4 опции и значения по умолчанию', JSON.stringify(settingsState.values) === JSON.stringify(['Нормально', 'Нормально', '#5f7669', '2 минуты']), JSON.stringify(settingsState.values));
    // Меняем скорость и длительность.
    await cdp.evaluate('(function () { var selects = document.querySelectorAll("#screen select"); selects[0].value = "Быстро"; selects[0].dispatchEvent(new Event("change")); selects[3].value = "30 секунд"; selects[3].dispatchEvent(new Event("change")); })()');
    const savedOptions = JSON.parse(await cdp.evaluate('localStorage.getItem("vnim:v1:gameOptions:stars")'));
    check('Настройки: изменения сохраняются сразу', savedOptions && savedOptions.values.some(function (v) { return v.code === "speed" && v.value === "Быстро"; }) && savedOptions.values.some(function (v) { return v.code === "duration" && v.value === "30 секунд"; }), JSON.stringify(savedOptions));

    // 4. Старт раунда.
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Назад").click()');
    await waitFor(cdp, 'location.hash === "#stars"', 'возврат в меню игры');
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
    await waitFor(cdp, 'location.hash === "#stars/table" && !document.getElementById("game-table").hidden && !!document.getElementById("stars-canvas")', 'игровой стол');
    const tableState = JSON.parse(await cdp.evaluate('JSON.stringify({ canvas: { w: document.getElementById("stars-canvas").width, h: document.getElementById("stars-canvas").height }, topbarHidden: document.getElementById("topbar").hidden, backHidden: document.getElementById("topbar-back").hidden, state: VNIM.app.controller.state, round: JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")) })'));
    check('Игровой стол: canvas и верхняя панель', tableState.canvas.w > 0 && tableState.canvas.h > 0 && !tableState.topbarHidden && !tableState.backHidden, JSON.stringify(tableState.canvas));
    check('Старт: состояние running, roundState сохранён', tableState.state === 'running' && tableState.round && tableState.round.isFinished === false, tableState.state);

    // 5. Время и клик.
    // Для детерминированности проверки кликов останавливаем появление фигур:
    // клики при отсутствии видимых звёзд засчитываются все (согласованная логика).
    await cdp.evaluate('(function () { var e = VNIM.app.controller.game.engine; e.nextSpawnAt = 1e12; e.stars = []; })()');
    await sleep(1300);
    const afterTime = JSON.parse(await cdp.evaluate('JSON.stringify({ hud: document.getElementById("hud-time").textContent, duration: VNIM.app.controller.getSnapshot().duration })'));
    check('Раунд: таймер идёт', afterTime.duration >= 1 && afterTime.hud !== '00:00', JSON.stringify(afterTime));
    await cdp.evaluate('document.getElementById("game-stage").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100 }))');
    const afterClick = JSON.parse(await cdp.evaluate('JSON.stringify({ clicks: VNIM.app.controller.game.engine.clicks, score: VNIM.app.controller.getSnapshot().score, hud: document.getElementById("hud-score").textContent, label: document.querySelector(".stars-clicks") && document.querySelector(".stars-clicks").textContent })'));
    check('Клик по полю засчитан и отражён в HUD', afterClick.clicks === 1 && afterClick.score === 1 && afterClick.hud === 'Баллы: 1', JSON.stringify(afterClick));
    // Кнопка «Клик» и пробел.
    await cdp.evaluate('document.querySelector(".stars-click-btn").click()');
    await cdp.evaluate('window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " ", bubbles: true }))');
    const afterMoreClicks = JSON.parse(await cdp.evaluate('JSON.stringify({ clicks: VNIM.app.controller.game.engine.clicks, score: VNIM.app.controller.getSnapshot().score })'));
    check('Кнопка «Клик» и пробел увеличивают счёт', afterMoreClicks.clicks === 3 && afterMoreClicks.score === 3, JSON.stringify(afterMoreClicks));

    // 6. Пауза и подтверждение прерывания.
    await cdp.evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }))');
    await waitFor(cdp, 'VNIM.app.controller.state === "confirm" && !!document.querySelector(".modal")', 'модальное окно подтверждения');
    const confirmState = JSON.parse(await cdp.evaluate('JSON.stringify({ text: document.querySelector(".modal-text").textContent, buttons: Array.from(document.querySelectorAll(".modal-actions button")).map(b => b.textContent), time: VNIM.app.controller.getSnapshot().duration })'));
    check('Подтверждение прерывания: текст и кнопки', confirmState.text === 'Вы хотите прервать игру?' && JSON.stringify(confirmState.buttons) === JSON.stringify(['Да', 'Нет']), JSON.stringify(confirmState));
    const pausedDuration = confirmState.time;
    await sleep(1100);
    const stillPaused = await cdp.evaluate('VNIM.app.controller.getSnapshot().duration');
    check('На паузе время не растёт', stillPaused === pausedDuration, pausedDuration + ' → ' + stillPaused);
    // «Нет» — продолжаем.
    await cdp.evaluate('Array.from(document.querySelectorAll(".modal-actions button")).find(b => b.textContent === "Нет").click()');
    await waitFor(cdp, 'VNIM.app.controller.state === "running" && !document.querySelector(".modal")', 'возобновление после «Нет»');
    check('«Нет» снимает паузу и продолжает игру', true);
    // «Да» — прерываем.
    await cdp.evaluate('window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }))');
    await waitFor(cdp, 'VNIM.app.controller.state === "confirm"', 'повторное подтверждение');
    await cdp.evaluate('Array.from(document.querySelectorAll(".modal-actions button")).find(b => b.textContent === "Да").click()');
    await waitFor(cdp, 'location.hash === "#stars" && VNIM.app.controller.state === "idle"', 'возврат в меню игры после прерывания');
    const abortedState = JSON.parse(await cdp.evaluate('JSON.stringify({ round: JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")), stat: JSON.parse(localStorage.getItem("vnim:v1:gameStat:stars")), buttons: Array.from(document.querySelectorAll("#screen button")).map(b => b.textContent) })'));
    check('Прерывание: roundState isFinished=false, quality=0', abortedState.round.isFinished === false && abortedState.round.quality === 0 && abortedState.round.finishedAt === null, JSON.stringify(abortedState.round));
    check('Прерывание: статистика учитывает раунд, finished=0', abortedState.stat.rounds === 1 && abortedState.stat.finished === 0 && abortedState.stat.durationAll >= 1, JSON.stringify(abortedState.stat));
    check('Меню игры: появилась кнопка «Статистика»', abortedState.buttons.indexOf('Статистика') !== -1, JSON.stringify(abortedState.buttons));

    // 7. Статистика игры после прерывания.
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Статистика").click()');
    await waitFor(cdp, 'location.hash === "#stars/stats" && !!document.querySelector(".stats-list")', 'статистика игры');
    const gameStatsText = await cdp.evaluate('document.getElementById("screen").textContent');
    check('Статистика игры показывает последний раунд и прерывание', gameStatsText.indexOf('Последний раунд') !== -1 && gameStatsText.indexOf('прерван') !== -1, gameStatsText.slice(0, 160));

    // 8. Нормальное завершение раунда и outro.
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Назад").click()');
    await waitFor(cdp, 'location.hash === "#stars"', 'возврат из статистики');
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
    await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'второй раунд');
    await sleep(300);
    // Ускоряем завершение: подводим таймер игры к концу.
    await cdp.evaluate('(function () { var e = VNIM.app.controller.game.engine; e.elapsedMs = e.settings.durationSeconds * 1000 - 250; e.nextSpawnAt = 1e12; })()');
    await waitFor(cdp, 'VNIM.app.controller.state === "outro" && !!document.querySelector(".outro")', 'outro-экран', 3000);
    const outroState = JSON.parse(await cdp.evaluate('JSON.stringify({ hash: location.hash, backHidden: document.getElementById("topbar-back").hidden, text: document.querySelector(".outro").textContent, round: JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")) })'));
    check('Outro: показан, кнопка «Назад» скрыта, хеш не изменился', outroState.hash === '#stars/table' && outroState.backHidden === true && outroState.text.indexOf('Поздравляем') !== -1, JSON.stringify(outroState));
    check('Нормальное завершение: roundState isFinished=true и quality рассчитан', outroState.round.isFinished === true && typeof outroState.round.quality === 'number' && !!outroState.round.finishedAt, JSON.stringify(outroState.round));
    // Во время outro навигация игнорируется.
    await cdp.evaluate('VNIM.app.router.goBack(); window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true }))');
    const duringOutro = await cdp.evaluate('location.hash');
    check('Во время outro «Назад» и Escape игнорируются', duringOutro === '#stars/table', duringOutro);
    await waitFor(cdp, 'location.hash === "#stars/stats" && VNIM.app.controller.state === "idle"', 'переход в статистику после outro', 4000);
    const finishedState = JSON.parse(await cdp.evaluate('JSON.stringify({ stat: JSON.parse(localStorage.getItem("vnim:v1:gameStat:stars")), details: JSON.parse(localStorage.getItem("vnim:v1:roundDetails:stars")), text: document.getElementById("screen").textContent })'));
    check('После outro: автоматический переход в статистику игры', finishedState.text.indexOf('Последний раунд') !== -1, finishedState.text.slice(0, 120));
    check('Статистика: завершённый раунд учтён в finished-полях', finishedState.stat.rounds === 2 && finishedState.stat.finished === 1 && finishedState.stat.durationFinished >= 0 && finishedState.details && finishedState.details.shownFigures >= 0, JSON.stringify(finishedState.stat));

    // 9. Главное меню и сводная статистика.
    await cdp.evaluate('VNIM.app.router.navigate("#main-menu")');
    await waitFor(cdp, 'location.hash === "#main-menu" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Тренажёр внимания"', 'главное меню после игры');
    const mainButtons = JSON.parse(await cdp.evaluate('JSON.stringify(Array.from(document.querySelectorAll("#screen button")).map(b => b.textContent))'));
    check('Главное меню: кнопка «Статистика» появилась', mainButtons.indexOf('Статистика') !== -1, JSON.stringify(mainButtons));
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Статистика").click()');
    await waitFor(cdp, 'location.hash === "#stats" && !!document.querySelector(".stats-list")', 'сводная статистика');
    const summaryText = await cdp.evaluate('document.getElementById("screen").textContent');
    check('Сводная статистика показывает игру и итоги', summaryText.indexOf('Считаем звёзды') !== -1 && summaryText.indexOf('Все игры') !== -1, summaryText.slice(0, 140));

    // 10. Перезагрузка посреди раунда — восстановление как прерванного.
    await cdp.evaluate('VNIM.app.router.navigate("#stars")');
    await waitFor(cdp, 'location.hash === "#stars" && document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды"', 'меню игры перед перезагрузкой');
    await cdp.evaluate('Array.from(document.querySelectorAll("#screen button")).find(b => b.textContent === "Старт").click()');
    await waitFor(cdp, 'location.hash === "#stars/table" && VNIM.app.controller.state === "running"', 'третий раунд');
    await sleep(1200);
    const beforeReload = JSON.parse(await cdp.evaluate('JSON.stringify({ round: JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")), stat: JSON.parse(localStorage.getItem("vnim:v1:gameStat:stars")) })'));
    await cdp.send('Page.reload');
    await waitFor(cdp, 'document.querySelector(".menu-title") && document.querySelector(".menu-title").textContent === "Считаем звёзды" && VNIM.app && VNIM.app.router && location.hash === "#stars"', 'перезагрузка и меню игры');
    const afterReload = JSON.parse(await cdp.evaluate('JSON.stringify({ round: JSON.parse(localStorage.getItem("vnim:v1:roundState:stars")), stat: JSON.parse(localStorage.getItem("vnim:v1:gameStat:stars")), hash: location.hash })'));
    check('Перезагрузка посреди раунда: раунд учтён как прерванный один раз, приложение снова активно', afterReload.round.isFinished === false && afterReload.round.quality === 0 && afterReload.stat.rounds === beforeReload.stat.rounds && afterReload.stat.finished === beforeReload.stat.finished && afterReload.stat.durationAll >= beforeReload.stat.durationAll && afterReload.hash === '#stars', JSON.stringify({ stat: afterReload.stat, hash: afterReload.hash }));

    // 11. Вторая вкладка.
    const targets = await (await fetch('http://127.0.0.1:' + launched.port + '/json/list')).json();
    const newTarget = await (await fetch('http://127.0.0.1:' + launched.port + '/json/new?' + encodeURIComponent(indexUrl), { method: 'PUT' })).json();
    const second = new Cdp(newTarget.webSocketDebuggerUrl);
    await second.connect();
    await second.send('Runtime.enable');
    await waitFor(second, '!!document.querySelector(".blocked") && document.querySelector(".blocked").textContent.indexOf("другой вкладке") !== -1', 'сообщение второй вкладке', 8000);
    const secondState = JSON.parse(await second.evaluate('JSON.stringify({ blocked: !!document.querySelector(".blocked"), menu: !!document.querySelector(".menu-title") })'));
    check('Вторая вкладка показывает сообщение и не запускает приложение', secondState.blocked === true && secondState.menu === false, JSON.stringify(secondState));
    second.close();

    // 12. Консоль.
    const errors = cdp.console.filter(function (entry) { return entry.type === 'error' || entry.type === 'exception'; });
    check('В консоли нет необработанных ошибок', errors.length === 0, JSON.stringify(errors));
    const infoCount = cdp.console.filter(function (entry) { return entry.type === 'info' || entry.type === 'log'; }).length;
    check('Ключевые события логируются в консоль', infoCount > 0, 'info/log: ' + infoCount);
  } finally {
    cdp.close();
    try {
      launched.child.kill();
    } catch (error) {
      // уже завершён
    }
    await sleep(300);
    try {
      fs.rmSync(launched.profile, { recursive: true, force: true });
    } catch (error) {
      // профиль ещё занят — не критично
    }
  }
  console.log('\nВсего проверок: ' + results.length + ', пройдено: ' + results.length);
}

main().catch(function (error) {
  console.error('\nSMOKE FAILED: ' + error.message);
  process.exitCode = 1;
});
