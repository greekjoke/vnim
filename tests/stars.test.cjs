'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const stars = require('../js/games/stars.js');
const { StarsEngine, StarsGame, parseSettings, qualityFromCounts, easeInOut, starAlpha, SPEED_PRESETS, CONTRAST_PRESETS, DURATION_PRESETS } = stars;

function approx(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9, (message || '') + ' ожидалось ' + expected + ', получено ' + actual);
}

test('Считаем звёзды: формула качества', function () {
  assert.equal(qualityFromCounts(10, 10), 100);
  assert.equal(qualityFromCounts(10, 0), 0);
  assert.equal(qualityFromCounts(0, 10), 0);
  assert.equal(qualityFromCounts(0, 0), 0);
  assert.equal(qualityFromCounts(10, 5), (1 - 5 / 15) * 100);
  assert.equal(qualityFromCounts(5, 10), (1 - 5 / 15) * 100);
  assert.equal(qualityFromCounts(16, 15), (1 - 1 / 31) * 100);
});

test('Считаем звёзды: настройки по умолчанию и диапазоны', function () {
  const defaults = parseSettings([]);
  assert.equal(defaults.speed, 'Нормально');
  assert.equal(defaults.minIntervalMs, 600);
  assert.equal(defaults.maxIntervalMs, 2000);
  assert.equal(defaults.contrastValue, 0.5);
  assert.equal(defaults.background, '#5f7669');
  assert.equal(defaults.durationSeconds, 120);
  assert.deepEqual(SPEED_PRESETS['Медленно'], [1200, 5000]);
  assert.deepEqual(SPEED_PRESETS['Быстро'], [200, 1500]);
  assert.equal(CONTRAST_PRESETS['Слабый'], 0.2);
  assert.equal(CONTRAST_PRESETS['Сильный'], 0.8);
  assert.equal(DURATION_PRESETS['30 секунд'], 30);
  assert.equal(DURATION_PRESETS['5 минут'], 300);
  const custom = parseSettings([
    { code: 'speed', value: 'Быстро' },
    { code: 'contrast', value: 'Сильный' },
    { code: 'background', value: '#694d70' },
    { code: 'duration', value: '30 секунд' }
  ]);
  assert.equal(custom.minIntervalMs, 200);
  assert.equal(custom.maxIntervalMs, 1500);
  assert.equal(custom.contrastValue, 0.8);
  assert.equal(custom.background, '#694d70');
  assert.equal(custom.durationSeconds, 30);
});

test('Считаем звёзды: клик между показами засчитывается всегда', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([]);
  const first = engine.registerClick();
  const second = engine.registerClick();
  assert.equal(first.counted, true);
  assert.equal(second.counted, true);
  assert.equal(engine.clicks, 2);
  assert.equal(engine.getScore(), 2);
  assert.equal(engine.shownFigures, 0);
});

test('Считаем звёзды: одна фигура даёт максимум один балл', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.nextSpawnAt = 100;
  engine.update(100);
  assert.equal(engine.shownFigures, 1);
  assert.equal(engine.stars.length, 1);
  const first = engine.registerClick();
  const second = engine.registerClick();
  assert.equal(first.counted, true);
  assert.equal(first.reason, 'figure');
  assert.equal(second.counted, false);
  assert.equal(second.reason, 'all-marked');
  assert.equal(engine.clicks, 1);
});

test('Считаем звёзды: при перекрытии клики распределяются по неотмеченным фигурам', function () {
  let calls = 0;
  const values = [0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const engine = new StarsEngine({
    width: 800,
    height: 600,
    random: function () { return values[calls++ % values.length]; }
  });
  engine.start([]);
  // Быстрое появление: при интервале 600 мс накапливаем две видимые фигуры.
  engine.settings.minIntervalMs = 100;
  engine.settings.maxIntervalMs = 100;
  engine.settings.durationSeconds = 60;
  engine.nextSpawnAt = 100;
  engine.update(100);
  engine.stars[0].hideAt = 1000;
  engine.nextSpawnAt = 200;
  engine.update(100);
  assert.equal(engine.stars.length, 2);
  const first = engine.registerClick();
  const second = engine.registerClick();
  const third = engine.registerClick();
  assert.equal(first.counted, true);
  assert.equal(second.counted, true);
  assert.equal(third.counted, false);
  assert.equal(engine.clicks, 2);
  assert.notEqual(first.starId, second.starId);
});

test('Считаем звёзды: клик после завершения раунда игнорируется', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([{ code: 'duration', value: '30 секунд' }]);
  let finished = false;
  for (let i = 0; i < 40; i += 1) {
    const result = engine.update(1000);
    if (result.finishedNow) {
      finished = true;
      break;
    }
  }
  assert.equal(finished, true);
  assert.equal(engine.finished, true);
  const clicksBefore = engine.clicks;
  const result = engine.registerClick();
  assert.equal(result.counted, false);
  assert.equal(engine.clicks, clicksBefore);
  assert.equal(engine.stars.length, 0);
});

test('Считаем звёзды: размер фигуры 1–5% ширины, отступ не менее 10px, поворот и появление случайны', function () {
  let seq = [0, 0, 0, 0, 0.999, 0.999, 0.999, 0.999];
  let index = 0;
  const engine = new StarsEngine({
    width: 1000,
    height: 700,
    random: function () { return seq[index++ % seq.length]; }
  });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.nextSpawnAt = 50;
  engine.update(50);
  assert.equal(engine.shownFigures, 1);
  const star = engine.stars[0];
  assert.ok(star.size >= 10 && star.size <= 50, 'size=' + star.size);
  assert.ok(star.x >= 10);
  assert.ok(star.y >= 10);
  assert.ok(star.x + star.size <= 1000 - 10 + 1e-6);
  assert.ok(star.y + star.size <= 700 - 10 + 1e-6);
  assert.ok(star.rotation >= 0 && star.rotation < Math.PI * 2);
  assert.ok(star.hideAt > star.bornAt);
  // Вторая фигура может появиться, пока первая видна (перекрытие разрешено).
  seq = [0, 0, 0, 0, 0, 0, 0, 0];
  index = 0;
  engine.nextSpawnAt = 100;
  engine.update(50);
  assert.equal(engine.stars.length, 2);
  assert.ok(engine.shownFigures >= 2);
});

test('Считаем звёзды: ресайз сохраняет позиции и размеры в допустимой области', function () {
  const engine = new StarsEngine({ width: 1000, height: 700, random: function () { return 0.999; } });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.nextSpawnAt = 50;
  engine.update(50);
  assert.equal(engine.stars.length, 1);
  engine.resize(320, 480);
  const star = engine.stars[0];
  assert.ok(star.size >= 3.2 && star.size <= 16, 'size=' + star.size);
  assert.ok(star.x >= 10);
  assert.ok(star.y >= 10);
  assert.ok(star.x + star.size <= 320 - 10 + 1e-6);
  assert.ok(star.y + star.size <= 480 - 10 + 1e-6);
  assert.equal(engine.width, 320);
  assert.equal(engine.height, 480);
});

test('Считаем звёзды: пауза останавливает время и появление фигур', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.update(500);
  assert.equal(engine.shownFigures, 0);
  engine.pause();
  engine.update(5000);
  assert.equal(engine.elapsedMs, 500);
  assert.equal(engine.shownFigures, 0);
  engine.resume();
  engine.update(500);
  assert.equal(engine.elapsedMs, 1000);
  assert.equal(engine.shownFigures, 0);
  engine.update(300);
  assert.equal(engine.elapsedMs, 1300);
  assert.equal(engine.shownFigures, 1);
});

test('Считаем звёзды: после pause() и resume() движок снова считает время и показывает фигуры', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.update(300);
  engine.pause();
  engine.update(300);
  assert.equal(engine.elapsedMs, 300);
  assert.equal(engine.shownFigures, 0);
  engine.resume();
  engine.update(1000);
  assert.equal(engine.elapsedMs, 1300);
  assert.equal(engine.shownFigures, 1);
});

test('Считаем звёзды: HUD показывает клики и оставшееся время, не показывая число фигур', function () {
  const game = new stars.StarsGame(null);
  game._clicksLabel = { textContent: '' };
  game._remainingLabel = { textContent: '' };
  game.engine.start([{ code: 'duration', value: '30 секунд' }]);
  game.engine.shownFigures = 5;
  game.engine.clicks = 2;
  game._updateHud(true);
  assert.equal(game._clicksLabel.textContent, 'Клики: 2');
  assert.equal(game._remainingLabel.textContent, 'Осталось: 00:30');
  assert.ok(game._clicksLabel.textContent.indexOf('Показано') === -1);
  assert.ok(game._remainingLabel.textContent.indexOf('5') === -1);
  game.engine.elapsedMs = 2500;
  assert.equal(game.engine.remainingSeconds(), 28);
  game._updateHud(false);
  assert.equal(game._remainingLabel.textContent, 'Осталось: 00:28');
  // resume() игры снимает паузу движка.
  game.engine.pause();
  game.resume();
  assert.equal(game.engine.running, true);
});

test('Считаем звёзды: завершение по времени и детали раунда', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([{ code: 'duration', value: '30 секунд' }]);
  engine.update(600);
  engine.registerClick();
  let finished = false;
  for (let i = 0; i < 40 && !finished; i += 1) {
    finished = engine.update(1000).finishedNow;
  }
  assert.equal(finished, true);
  const details = engine.details();
  assert.equal(details.shownFigures, engine.shownFigures);
  assert.equal(details.clicks, 1);
  assert.equal(details.quality, engine.quality());
  assert.equal(details.matchPercent, engine.quality());
});

test('Считаем звёзды: easeInOut — smoothstep с ограничением [0, 1]', function () {
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(0.5), 0.5);
  assert.equal(easeInOut(1), 1);
  assert.equal(easeInOut(-1), 0);
  assert.equal(easeInOut(2), 1);
  approx(easeInOut(0.25), 0.15625);
  approx(easeInOut(0.75), 0.84375);
  let previous = -1;
  for (let i = 0; i <= 20; i += 1) {
    const value = easeInOut(i / 20);
    assert.ok(value >= previous, 'easeInOut должен быть неубывающим при u=' + (i / 20));
    previous = value;
  }
});

test('Считаем звёзды: starAlpha — значения на концах и в середине жизни', function () {
  const star = { bornAt: 1000, hideAt: 3000 };
  assert.equal(starAlpha(star, 1000, 0.5), 0);
  approx(starAlpha(star, 2000, 0.5), 0.5);
  assert.equal(starAlpha(star, 3000, 0.5), 0);
  assert.equal(starAlpha(star, 1000, 0.2), 0);
  approx(starAlpha(star, 2000, 0.2), 0.2);
  assert.equal(starAlpha(star, 3000, 0.2), 0);
  assert.equal(starAlpha(star, 1000, 0.8), 0);
  approx(starAlpha(star, 2000, 0.8), 0.8);
  assert.equal(starAlpha(star, 3000, 0.8), 0);
  // В четверти и трёх четвертях жизни smoothstep даёт половину пика.
  approx(starAlpha(star, 1500, 0.8), 0.8 * 0.5);
  approx(starAlpha(star, 2500, 0.8), 0.8 * 0.5);
});

test('Считаем звёзды: starAlpha симметрична и монотонна на половинах жизни', function () {
  const star = { bornAt: 500, hideAt: 2500 };
  const duration = star.hideAt - star.bornAt;
  const peak = 0.8;
  // Симметрия alpha(t) = alpha(T - t).
  for (let i = 0; i <= 40; i += 1) {
    const offset = (duration * i) / 40;
    const rising = starAlpha(star, star.bornAt + offset, peak);
    const falling = starAlpha(star, star.hideAt - offset, peak);
    approx(rising, falling, 'симметрия при offset=' + offset);
  }
  // Первая половина не убывает, вторая не возрастает.
  let previous = -1;
  for (let i = 0; i <= 20; i += 1) {
    const value = starAlpha(star, star.bornAt + (duration / 2) * (i / 20), peak);
    assert.ok(value >= previous - 1e-12, 'рост должен быть неубывающим при i=' + i);
    previous = value;
  }
  previous = peak + 1;
  for (let i = 0; i <= 20; i += 1) {
    const value = starAlpha(star, star.bornAt + duration / 2 + (duration / 2) * (i / 20), peak);
    assert.ok(value <= previous + 1e-12, 'спад должен быть невозрастающим при i=' + i);
    previous = value;
  }
});

test('Считаем звёзды: starAlpha масштабируется по пику и ограничивает пик [0, 1]', function () {
  const star = { bornAt: 0, hideAt: 1000 };
  [0.2, 0.5, 0.8].forEach(function (peak) {
    approx(starAlpha(star, 500, peak), peak, 'пик ' + peak);
    approx(starAlpha(star, 250, peak), peak * easeInOut(0.5), 'четверть при пике ' + peak);
    approx(starAlpha(star, 750, peak), peak * easeInOut(0.5), 'три четверти при пике ' + peak);
  });
  approx(starAlpha(star, 500, 2), 1, 'пик больше 1 ограничивается единицей');
  assert.equal(starAlpha(star, 500, 0), 0);
  assert.equal(starAlpha(star, 500, -0.5), 0);
});

test('Считаем звёзды: starAlpha ограничивает время и защищён от нулевой длительности', function () {
  const star = { bornAt: 1000, hideAt: 3000 };
  assert.equal(starAlpha(star, 0, 0.5), 0);
  assert.equal(starAlpha(star, 999, 0.5), 0);
  assert.equal(starAlpha(star, -500, 0.5), 0);
  assert.equal(starAlpha(star, 3000, 0.5), 0);
  assert.equal(starAlpha(star, 5000, 0.5), 0);
  // Нулевая и отрицательная длительность жизни: 0 без деления на ноль и NaN.
  const zero = { bornAt: 1000, hideAt: 1000 };
  const negative = { bornAt: 1000, hideAt: 500 };
  assert.equal(starAlpha(zero, 1000, 0.5), 0);
  assert.equal(starAlpha(zero, 1500, 0.5), 0);
  assert.equal(starAlpha(negative, 700, 0.5), 0);
  assert.equal(starAlpha(negative, 1200, 0.5), 0);
  assert.ok(!Number.isNaN(starAlpha(zero, 1000, 0.5)));
});

test('Считаем звёзды: звезда с alpha = 0 при рождении остаётся в N и доступна для клика', function () {
  const engine = new StarsEngine({ width: 800, height: 600, random: function () { return 0.5; } });
  engine.start([]);
  engine.settings.durationSeconds = 60;
  engine.nextSpawnAt = 100;
  engine.update(100);
  assert.equal(engine.stars.length, 1);
  assert.equal(engine.shownFigures, 1);
  const star = engine.stars[0];
  assert.equal(star.bornAt, engine.elapsedMs);
  assert.equal(starAlpha(star, engine.elapsedMs, engine.settings.contrastValue), 0);
  // Пауза замораживает активное время и alpha; после возобновления время идёт дальше.
  engine.pause();
  engine.update(10000);
  assert.equal(engine.elapsedMs, 100);
  assert.equal(starAlpha(star, engine.elapsedMs, engine.settings.contrastValue), 0);
  engine.resume();
  const duration = star.hideAt - star.bornAt;
  engine.update(duration / 2);
  approx(engine.elapsedMs, star.bornAt + duration / 2);
  approx(starAlpha(star, engine.elapsedMs, engine.settings.contrastValue), engine.settings.contrastValue);
  const result = engine.registerClick();
  assert.equal(result.counted, true);
  assert.equal(result.reason, 'figure');
  assert.equal(result.starId, star.id);
  assert.equal(engine.clicks, 1);
  assert.equal(engine.shownFigures, 1);
});

test('Считаем звёзды: _drawStar применяет starAlpha и не рисует при alpha <= 0', function () {
  const game = new StarsGame(null);
  game.engine.start([]);
  game.engine.settings.contrastValue = 0.8;
  const calls = { save: 0, restore: 0, fill: 0, fillAlpha: null, drawImage: 0 };
  game.ctx = {
    globalAlpha: 1,
    save: function () { calls.save += 1; },
    restore: function () { calls.restore += 1; },
    translate: function () {},
    rotate: function () {},
    beginPath: function () {},
    moveTo: function () {},
    lineTo: function () {},
    closePath: function () {},
    fill: function () { calls.fill += 1; calls.fillAlpha = this.globalAlpha; },
    drawImage: function () { calls.drawImage += 1; }
  };
  const star = { id: 1, x: 10, y: 10, size: 40, rotation: 0, bornAt: 1000, hideAt: 3000, marked: false };
  // В момент рождения alpha = 0 — отрисовки нет, состояние ctx не меняется.
  game.engine.elapsedMs = 1000;
  game._drawStar(star);
  assert.equal(calls.save, 0);
  assert.equal(calls.restore, 0);
  assert.equal(calls.fill, 0);
  assert.equal(calls.drawImage, 0);
  assert.equal(game.ctx.globalAlpha, 1);
  // В середине жизни alpha = peak (0.8), векторный резерв рисуется с этой прозрачностью.
  game.imageReady = false;
  game.engine.elapsedMs = 2000;
  game._drawStar(star);
  assert.equal(calls.save, 1);
  assert.equal(calls.restore, 1);
  assert.equal(calls.fill, 1);
  approx(calls.fillAlpha, 0.8);
  // В конце жизни alpha = 0 — снова без отрисовки.
  game.engine.elapsedMs = 3000;
  game._drawStar(star);
  assert.equal(calls.save, 1);
  assert.equal(calls.fill, 1);
  // При peak = 0 отрисовки нет даже в середине жизни.
  game.engine.settings.contrastValue = 0;
  game.engine.elapsedMs = 2000;
  game._drawStar(star);
  assert.equal(calls.save, 1);
  assert.equal(calls.fill, 1);
});
