(function (global) {
  'use strict';

  function el(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function formatClock(totalSeconds) {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;
    if (hours > 0) {
      return hours + ':' + pad2(minutes) + ':' + pad2(rest);
    }
    return pad2(minutes) + ':' + pad2(rest);
  }

  function formatDate(iso) {
    if (!iso) {
      return '—';
    }
    const date = new Date(iso);
    if (isNaN(date.getTime())) {
      return '—';
    }
    try {
      return date.toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    } catch (error) {
      return date.toISOString();
    }
  }

  function formatPercent(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return '0.0%';
    }
    return (Math.round(number * 10) / 10).toFixed(1) + '%';
  }

  class UI {
    constructor(options) {
      const opts = options || {};
      this.document = opts.document || document;
      this.logger = opts.logger || null;
      this.screen = this.document.getElementById('screen');
      this.gameTable = this.document.getElementById('game-table');
      this.gameStage = this.document.getElementById('game-stage');
      this.gameExtra = this.document.getElementById('game-extra');
      this.topbar = this.document.getElementById('topbar');
      this.topbarBack = this.document.getElementById('topbar-back');
      this.hudTime = this.document.getElementById('hud-time');
      this.hudScore = this.document.getElementById('hud-score');
      this.modalRoot = this.document.getElementById('modal-root');
      this.outroRoot = this.document.getElementById('outro-root');
      this.blockedRoot = this.document.getElementById('blocked-root');
      this.confirm = null;
    }

    _clear(node) {
      if (node) {
        node.textContent = '';
      }
    }

    _showMenus() {
      this.screen.hidden = false;
      this.gameTable.hidden = true;
      this.topbar.hidden = true;
    }

    _button(doc, text, className, onClick) {
      const button = el(doc, 'button', className || 'btn', text);
      button.type = 'button';
      button.addEventListener('click', onClick);
      return button;
    }

    _menu(title, description) {
      const doc = this.document;
      this._showMenus();
      this._clear(this.screen);
      const wrap = el(doc, 'div', 'menu');
      const heading = el(doc, 'h1', 'menu-title', title);
      wrap.appendChild(heading);
      if (description) {
        wrap.appendChild(el(doc, 'p', 'menu-description', description));
      }
      this.screen.appendChild(wrap);
      return wrap;
    }

    _addButton(wrap, text, onClick, className) {
      const button = this._button(this.document, text, className, onClick);
      wrap.appendChild(button);
      return button;
    }

    showMain(params) {
      const doc = this.document;
      const wrap = this._menu('Тренажёр внимания');
      const list = el(doc, 'div', 'menu-list');
      for (const game of params.games || []) {
        list.appendChild(this._button(doc, game.title, 'btn btn-game', function () {
          params.onSelectGame(game.gameId);
        }));
      }
      wrap.appendChild(list);
      if (params.hasStats) {
        wrap.appendChild(el(doc, 'div', 'menu-divider'));
        this._addButton(wrap, 'Статистика', params.onStats);
      }
    }

    showGame(params) {
      const wrap = this._menu(params.desc.title, params.desc.description);
      this._addButton(wrap, 'Старт', params.onStart, 'btn btn-primary');
      this._addButton(wrap, 'Настройки', params.onSettings);
      if (params.hasStats) {
        this._addButton(wrap, 'Статистика', params.onStats);
      }
      this._addButton(wrap, 'Назад', params.onBack);
    }

    showSettings(params) {
      const doc = this.document;
      const wrap = this._menu('Настройки — ' + params.desc.title);
      const list = el(doc, 'div', 'settings');
      const optionMap = new Map();
      for (const option of params.desc.options || []) {
        optionMap.set(option.code, option);
      }
      for (const item of params.values || []) {
        const option = optionMap.get(item.code);
        if (!option) {
          continue;
        }
        const row = el(doc, 'div', 'option');
        const label = el(doc, 'label', 'option-title', option.title || option.code);
        const type = option.type || 'bool';
        if (type === 'list') {
          const select = el(doc, 'select', 'option-control');
          for (const value of option.options || []) {
            const opt = el(doc, 'option', null, value);
            opt.value = String(value);
            select.appendChild(opt);
          }
          select.value = String(item.value);
          select.addEventListener('change', function () {
            params.onChange(option.code, select.value);
          });
          row.appendChild(label);
          row.appendChild(select);
        } else if (type === 'range') {
          const range = Array.isArray(option.range) ? option.range : [0, 1];
          const input = el(doc, 'input', 'option-control');
          input.type = 'range';
          input.min = String(range[0]);
          input.max = String(range[1]);
          input.step = String((Number(range[1]) - Number(range[0])) / 100 || 0.01);
          input.value = String(item.value);
          const output = el(doc, 'span', 'option-value', String(item.value));
          input.addEventListener('input', function () {
            output.textContent = input.value;
            params.onChange(option.code, Number(input.value));
          });
          row.appendChild(label);
          row.appendChild(input);
          row.appendChild(output);
        } else {
          const input = el(doc, 'input', 'option-control option-checkbox');
          input.type = 'checkbox';
          input.checked = item.value === true;
          input.addEventListener('change', function () {
            params.onChange(option.code, input.checked);
          });
          label.appendChild(input);
          row.appendChild(label);
        }
        if (option.description) {
          row.appendChild(el(doc, 'p', 'option-description', option.description));
        }
        list.appendChild(row);
      }
      wrap.appendChild(list);
      this._addButton(wrap, 'Назад', params.onBack);
    }

    _statRows(wrap, rows) {
      const doc = this.document;
      const table = el(doc, 'dl', 'stats-list');
      for (const row of rows) {
        table.appendChild(el(doc, 'dt', null, row[0]));
        table.appendChild(el(doc, 'dd', null, row[1]));
      }
      wrap.appendChild(table);
    }

    showGameStats(params) {
      const doc = this.document;
      const wrap = this._menu('Статистика — ' + params.desc.title);
      const stat = params.stat;
      const round = params.round;
      const details = params.details;
      if (stat) {
        const average = stat.rounds > 0 ? stat.qualityAllRounds / stat.rounds : 0;
        wrap.appendChild(el(doc, 'h2', 'section-title', 'Всего'));
        this._statRows(wrap, [
          ['Время в игре', formatClock(stat.durationAll)],
          ['Раундов сыграно', String(stat.rounds)],
          ['Раундов завершено', String(stat.finished)],
          ['Набрано баллов', String(stat.scoreAllRounds)],
          ['Среднее качество', formatPercent(average)]
        ]);
      } else {
        wrap.appendChild(el(doc, 'p', 'menu-description', 'Раундов ещё не было.'));
      }
      if (round) {
        wrap.appendChild(el(doc, 'h2', 'section-title', 'Последний раунд'));
        const rows = [
          ['Дата', formatDate(round.startedAt)],
          ['Время', formatClock(round.duration)],
          ['Баллы', String(round.score)],
          ['Качество', round.isFinished ? formatPercent(round.quality) : '0.0% (раунд прерван)']
        ];
        if (details && details.shownFigures !== undefined) {
          rows.push(['Показано фигур', String(details.shownFigures)]);
        }
        if (details && details.clicks !== undefined) {
          rows.push(['Кликов', String(details.clicks)]);
        }
        if (details && details.matchPercent !== undefined) {
          rows.push(['Совпадение', formatPercent(details.matchPercent)]);
        }
        this._statRows(wrap, rows);
      }
      this._addButton(wrap, 'Назад', params.onBack);
    }

    showSummary(params) {
      const doc = this.document;
      const wrap = this._menu('Сводная статистика');
      const entries = params.entries || [];
      if (entries.length === 0) {
        wrap.appendChild(el(doc, 'p', 'menu-description', 'Статистики пока нет.'));
      } else {
        let rounds = 0;
        let finished = 0;
        let duration = 0;
        let score = 0;
        let quality = 0;
        for (const entry of entries) {
          rounds += entry.stat.rounds;
          finished += entry.stat.finished;
          duration += entry.stat.durationAll;
          score += entry.stat.scoreAllRounds;
          quality += entry.stat.qualityAllRounds;
        }
        wrap.appendChild(el(doc, 'h2', 'section-title', 'Все игры'));
        this._statRows(wrap, [
          ['Общее время', formatClock(duration)],
          ['Раундов сыграно', String(rounds)],
          ['Раундов завершено', String(finished)],
          ['Набрано баллов', String(score)],
          ['Среднее качество', formatPercent(rounds > 0 ? quality / rounds : 0)]
        ]);
        for (const entry of entries) {
          wrap.appendChild(el(doc, 'h2', 'section-title', entry.desc.title));
          this._statRows(wrap, [
            ['Время', formatClock(entry.stat.durationAll)],
            ['Раундов', String(entry.stat.rounds)],
            ['Баллов', String(entry.stat.scoreAllRounds)],
            ['Среднее качество', formatPercent(entry.stat.rounds > 0 ? entry.stat.qualityAllRounds / entry.stat.rounds : 0)]
          ]);
        }
      }
      this._addButton(wrap, 'Назад', params.onBack);
    }

    showTable() {
      this.screen.hidden = true;
      this.gameTable.hidden = false;
      this.topbar.hidden = false;
      this.setBackVisible(true);
      this.updateTopbar(0, 0);
    }

    setBackVisible(visible) {
      this.topbarBack.hidden = !visible;
    }

    updateTopbar(score, durationSeconds) {
      this.hudTime.textContent = formatClock(durationSeconds);
      this.hudScore.textContent = 'Баллы: ' + String(score || 0);
    }

    showConfirm(params) {
      const doc = this.document;
      this._clear(this.modalRoot);
      const backdrop = el(doc, 'div', 'modal-backdrop');
      const modal = el(doc, 'div', 'modal');
      modal.appendChild(el(doc, 'p', 'modal-text', 'Вы хотите прервать игру?'));
      const actions = el(doc, 'div', 'modal-actions');
      actions.appendChild(this._button(doc, 'Да', 'btn btn-primary', function () {
        params.onYes();
      }));
      actions.appendChild(this._button(doc, 'Нет', 'btn', function () {
        params.onNo();
      }));
      modal.appendChild(actions);
      backdrop.appendChild(modal);
      this.modalRoot.appendChild(backdrop);
      this.confirm = params;
    }

    hideConfirm() {
      this._clear(this.modalRoot);
      this.confirm = null;
    }

    showOutro() {
      const doc = this.document;
      this._clear(this.outroRoot);
      this.setBackVisible(false);
      const overlay = el(doc, 'div', 'outro');
      overlay.appendChild(el(doc, 'p', 'outro-title', 'Поздравляем!'));
      overlay.appendChild(el(doc, 'p', 'outro-text', 'Игра завершена'));
      this.outroRoot.appendChild(overlay);
    }

    hideOutro() {
      this._clear(this.outroRoot);
      this.setBackVisible(true);
    }

    showBlocked() {
      const doc = this.document;
      this._clear(this.blockedRoot);
      const overlay = el(doc, 'div', 'blocked');
      overlay.appendChild(el(doc, 'p', 'blocked-text', 'Приложение уже работает в другой вкладке.'));
      this.blockedRoot.appendChild(overlay);
    }

    hideBlocked() {
      this._clear(this.blockedRoot);
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.UI = UI;
  global.VNIM.formatClock = formatClock;
  global.VNIM.formatDate = formatDate;
  global.VNIM.formatPercent = formatPercent;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      UI: UI,
      formatClock: formatClock,
      formatDate: formatDate,
      formatPercent: formatPercent
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
