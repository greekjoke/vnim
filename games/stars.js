/* Сгенерировано из games/stars.json командой node tools/sync-game-metadata.mjs.
   Не редактировать вручную: правьте JSON и запускайте генератор. */
(function (global) {
  'use strict';
  global.VNIM = global.VNIM || {};
  global.VNIM.gameDescriptors = global.VNIM.gameDescriptors || {};
  global.VNIM.gameDescriptors['stars'] = {
    "gameId": "stars",
    "title": "Считаем звёзды",
    "description": "Сосчитайте количество фигур, которые заметите на экране по ходу игры. Для учёта нажимайте пробел или кнопку «Клик».",
    "styles": true,
    "options": [
      {
        "code": "speed",
        "title": "Скорость",
        "description": "Общий темп игры: частота появления фигур и время их видимости.",
        "type": "list",
        "options": [
          "Медленно",
          "Нормально",
          "Быстро"
        ],
        "default": "Нормально"
      },
      {
        "code": "contrast",
        "title": "Контраст",
        "description": "Визуальная контрастность фигуры относительно фона.",
        "type": "list",
        "options": [
          "Слабый",
          "Нормально",
          "Сильный"
        ],
        "default": "Нормально"
      },
      {
        "code": "background",
        "title": "Фон",
        "description": "Цвет фона игрового стола.",
        "type": "list",
        "options": [
          "#F2F0EB",
          "#8e8368",
          "#5f7669",
          "#4d5670",
          "#694d70"
        ],
        "default": "#5f7669"
      },
      {
        "code": "duration",
        "title": "Длительность игры",
        "description": "Сколько длится один раунд.",
        "type": "list",
        "options": [
          "30 секунд",
          "1 минута",
          "2 минуты",
          "5 минут"
        ],
        "default": "2 минуты"
      }
    ],
    "custom": {
      "script": "js/games/stars.js",
      "style": "css/games/stars.css",
      "media": "media/stars/star.svg"
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
