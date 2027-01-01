'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const stars = require('../js/games/stars.js');
const { StarsEngine, parseSettings, qualityFromCounts, SPEED_PRESETS, CONTRAST_PRESETS, DURATION_PRESETS } = stars;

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
