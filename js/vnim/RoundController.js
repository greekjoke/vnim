(function (global) {
  'use strict';

  function generateRoundId() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'round-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  class RoundController {
    constructor(options) {
      const opts = options || {};
      this.stats = opts.stats;
      this.registry = opts.registry || null;
      this.logger = opts.logger || null;
      this.bus = opts.bus || null;
      this.now = opts.now || function () { return Date.now(); };
      this.raf = opts.requestAnimationFrame || function (cb) { return global.requestAnimationFrame(cb); };
      this.caf = opts.cancelAnimationFrame || function (id) { global.cancelAnimationFrame(id); };
      this.setTimeoutFn = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
      this.clearTimeoutFn = opts.clearTimeout || function (id) { clearTimeout(id); };
      this.outroMs = opts.outroMs || 2000;
      this.persistIntervalMs = opts.persistIntervalMs || 5000;
      this.maxDeltaMs = opts.maxDeltaMs || 1000;
      this.isDocumentHidden = opts.isDocumentHidden || function () {
        return typeof document !== 'undefined' && document.hidden === true;
      };
      this.generateRoundId = opts.generateRoundId || generateRoundId;

      this.state = 'idle';
      this.gameId = null;
      this.game = null;
      this.round = null;
      this.activeMs = 0;
      this.lastTs = null;
      this.lastWholeSecond = 0;
      this.rafId = null;
      this.lastPersistAt = 0;
      this.pausedByVisibility = false;
      this.outroTimer = null;
      this.host = this._createHost();
    }

    _emit(event, payload) {
      if (this.bus) {
        this.bus.emit(event, payload);
      }
    }

    _createHost() {
      const self = this;
      return {
        setScore: function (score) { self.setScore(score); },
        finish: function () { return self.finish(); },
        setDetails: function (details) { self.setDetails(details); },
        getScore: function () { return self.getSnapshot().score; },
        getDuration: function () { return self.getSnapshot().duration; },
        isRunning: function () { return self.state === 'running'; },
        isActive: function () { return self.state !== 'idle'; }
      };
    }

    _syncDuration() {
      if (!this.gameId) {
        return;
      }
      const whole = Math.floor(this.activeMs / 1000);
      if (whole !== this.lastWholeSecond) {
        this.lastWholeSecond = whole;
        const updated = this.stats.updateRound(this.gameId, { duration: whole });
        if (updated) {
          this.round = updated.round;
        }
      }
    }

    _startLoop() {
      if (this.rafId !== null || this.state !== 'running') {
        return;
      }
      const self = this;
      const step = function (ts) {
        self.rafId = null;
        if (self.state !== 'running') {
          return;
        }
        self._frame(ts);
        if (self.state === 'running') {
          self.rafId = self.raf(step);
        }
      };
      this.rafId = this.raf(step);
    }

    _stopLoop() {
      if (this.rafId !== null) {
        this.caf(this.rafId);
        this.rafId = null;
      }
    }

    _frame(ts) {
      const nowTs = Number.isFinite(ts) ? ts : this.now();
      if (this.lastTs === null) {
        this.lastTs = nowTs;
      }
      const rawDelta = Math.max(0, nowTs - this.lastTs);
      this.lastTs = nowTs;
      const delta = Math.min(rawDelta, this.maxDeltaMs);
      this.activeMs += delta;

      const whole = Math.floor(this.activeMs / 1000);
      if (whole !== this.lastWholeSecond) {
        this.lastWholeSecond = whole;
        const updated = this.stats.updateRound(this.gameId, { duration: whole });
        if (updated) {
          this.round = updated.round;
        }
        const currentTime = this.now();
        if (currentTime - this.lastPersistAt >= this.persistIntervalMs) {
          this.stats.persist(this.gameId);
          this.lastPersistAt = currentTime;
        }
        this._emit('round:tick', this.getSnapshot());
      }

      if (this.game && typeof this.game.render === 'function') {
        try {
          this.game.render(rawDelta);
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка render игры «' + this.gameId + '»', error);
          }
        }
      }
    }

    getSnapshot() {
      const whole = Math.floor(this.activeMs / 1000);
      return {
        state: this.state,
        gameId: this.gameId,
        roundId: this.round ? this.round.roundId : null,
        duration: whole,
        activeMs: this.activeMs,
        score: this.round ? this.round.score : 0,
        isFinished: this.round ? this.round.isFinished === true : false
      };
    }

    start(gameId, options) {
      if (this.state !== 'idle') {
        if (this.logger) {
          this.logger.warn('Раунд уже идёт — повторный старт проигнорирован');
        }
        return false;
      }
      const game = this.registry ? this.registry.getInstance(gameId) : null;
      if (!game) {
        if (this.logger) {
          this.logger.error('Не удалось начать раунд: игра «' + gameId + '» не загружена');
        }
        return false;
      }
      const roundId = this.generateRoundId();
      const round = this.stats.startRound(gameId, { roundId: roundId });
      this.gameId = gameId;
      this.game = game;
      this.round = round;
      this.activeMs = 0;
      this.lastTs = null;
      this.lastWholeSecond = 0;
      this.lastPersistAt = this.now();
      this.pausedByVisibility = false;
      this.state = 'running';
      try {
        game.start(Array.isArray(options) ? options : []);
      } catch (error) {
        if (this.logger) {
          this.logger.error('Ошибка запуска игры «' + gameId + '»', error);
        }
        this.stats.abortRound(gameId);
        this._reset();
        return false;
      }
      this._emit('round:started', this.getSnapshot());
      this._startLoop();
      return true;
    }

    pause() {
      if (this.state !== 'running') {
        return false;
      }
      this.state = 'paused';
      this._stopLoop();
      this._syncDuration();
      if (this.game && typeof this.game.pause === 'function') {
        try {
          this.game.pause();
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка pause игры «' + this.gameId + '»', error);
          }
        }
      }
      this.stats.persist(this.gameId);
      this.lastPersistAt = this.now();
      this._emit('round:paused', this.getSnapshot());
      return true;
    }

    resume() {
      if (this.state !== 'paused') {
        return false;
      }
      this.state = 'running';
      this.lastTs = null;
      this.pausedByVisibility = false;
      this._resumeGame();
      this._emit('round:resumed', this.getSnapshot());
      this._startLoop();
      return true;
    }

    _resumeGame() {
      if (this.game && typeof this.game.resume === 'function') {
        try {
          this.game.resume();
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка resume игры «' + this.gameId + '»', error);
          }
        }
      }
    }

    requestAbort(source) {
      if (this.state === 'outro' || this.state === 'idle' || this.state === 'confirm') {
        return false;
      }
      if (this.state === 'running') {
        this.pause();
      }
      this.state = 'confirm';
      this._emit('round:confirm', Object.assign({ source: source || 'back' }, this.getSnapshot()));
      return true;
    }

    cancelAbort() {
      if (this.state !== 'confirm') {
        return false;
      }
      if (this.isDocumentHidden()) {
        this.state = 'paused';
        this.pausedByVisibility = true;
      } else {
        this.state = 'running';
        this.lastTs = null;
        this._resumeGame();
        this._startLoop();
      }
      this._emit('round:resumed', this.getSnapshot());
      return true;
    }

    confirmAbort() {
      if (this.state !== 'confirm') {
        return false;
      }
      const gameId = this.gameId;
      const game = this.game;
      this._stopLoop();
      this._syncDuration();
      this.stats.abortRound(gameId);
      if (game && typeof game.stop === 'function') {
        try {
          game.stop();
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка stop игры «' + gameId + '»', error);
          }
        }
      }
      this._clearOutro();
      this._reset();
      this._emit('round:aborted', { gameId: gameId });
      this._emit('round:exited', { gameId: gameId, reason: 'aborted' });
      return true;
    }

    finish() {
      if (this.state !== 'running') {
        if (this.logger) {
          this.logger.warn('onFinished вне активного раунда проигнорирован');
        }
        return false;
      }
      const gameId = this.gameId;
      let quality = 0;
      try {
        quality = Number(this.game.calcQuality());
      } catch (error) {
        if (this.logger) {
          this.logger.error('Ошибка calcQuality игры «' + gameId + '»', error);
        }
        quality = 0;
      }
      if (!Number.isFinite(quality)) {
        quality = 0;
      }
      this._stopLoop();
      this._syncDuration();
      const stat = this.stats.finishRound(gameId, { quality: quality });
      this.state = 'outro';
      this._emit('round:finished', { gameId: gameId, quality: quality, stat: stat });
      this._emit('round:outro', { gameId: gameId });
      const self = this;
      this._clearOutro();
      this.outroTimer = this.setTimeoutFn(function () {
        self.outroTimer = null;
        self._completeOutro();
      }, this.outroMs);
      return true;
    }

    _completeOutro() {
      if (this.state !== 'outro') {
        return;
      }
      const gameId = this.gameId;
      const game = this.game;
      this.state = 'idle';
      this._reset();
      if (game && typeof game.stop === 'function') {
        try {
          game.stop();
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка stop игры «' + gameId + '»', error);
          }
        }
      }
      if (this.registry) {
        try {
          Promise.resolve(this.registry.unload(gameId)).catch(function (error) {
            if (this.logger) {
              this.logger.error('Ошибка выгрузки игры после outro', error);
            }
          }.bind(this));
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка выгрузки игры после outro', error);
          }
        }
      }
      this._emit('round:exited', { gameId: gameId, reason: 'finished' });
    }

    _clearOutro() {
      if (this.outroTimer !== null) {
        this.clearTimeoutFn(this.outroTimer);
        this.outroTimer = null;
      }
    }

    _reset() {
      this.gameId = null;
      this.game = null;
      this.round = null;
      this.activeMs = 0;
      this.lastTs = null;
      this.lastWholeSecond = 0;
      this.lastPersistAt = 0;
      this.pausedByVisibility = false;
      this.state = 'idle';
    }

    setScore(score) {
      if (this.state !== 'running') {
        return;
      }
      const value = Math.max(0, Math.trunc(Number(score) || 0));
      const updated = this.stats.updateRound(this.gameId, { score: value });
      if (updated) {
        this.round = updated.round;
        this.stats.persist(this.gameId);
        this.lastPersistAt = this.now();
        this._emit('round:score', this.getSnapshot());
      }
    }

    setDetails(details) {
      if (this.state === 'running' || this.state === 'paused' || this.state === 'confirm') {
        this.stats.setDetails(this.gameId, details);
      }
    }

    handleVisibilityChange(hidden) {
      if (hidden === true) {
        if (this.state === 'running') {
          this.pausedByVisibility = true;
          this.pause();
        }
      } else if (this.state === 'paused' && this.pausedByVisibility) {
        this.resume();
      }
    }

    playerClick(x, y) {
      if (this.state === 'running' && this.game && typeof this.game.playerClick === 'function') {
        this.game.playerClick(x, y);
      }
    }

    playerKeyUp(keyCode) {
      if (this.state === 'running' && this.game && typeof this.game.playerKeyUp === 'function') {
        this.game.playerKeyUp(keyCode);
      }
    }

    viewSizeUpdate(width, height) {
      if (this.game && typeof this.game.viewSizeUpdate === 'function') {
        this.game.viewSizeUpdate(width, height);
      }
    }

    stop() {
      this._stopLoop();
      this._clearOutro();
      if (this.game && typeof this.game.stop === 'function') {
        try {
          this.game.stop();
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка stop игры', error);
          }
        }
      }
      this._reset();
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.RoundController = RoundController;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { RoundController: RoundController };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
