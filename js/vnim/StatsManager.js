(function (global) {
  'use strict';

  const KEYS = {
    round: function (gameId) { return 'roundState:' + gameId; },
    stat: function (gameId) { return 'gameStat:' + gameId; },
    options: function (gameId) { return 'gameOptions:' + gameId; },
    details: function (gameId) { return 'roundDetails:' + gameId; }
  };

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function defaultStat(gameId) {
    return {
      gameId: gameId,
      lastRoundId: null,
      rounds: 0,
      firstRoundAt: null,
      durationAll: 0,
      durationFinished: 0,
      finished: 0,
      scoreAllRounds: 0,
      scoreAllFinished: 0,
      qualityAllRounds: 0,
      qualityFinishedRounds: 0
    };
  }

  class StatsManager {
    constructor(options) {
      const opts = options || {};
      this.storage = opts.storage;
      this.logger = opts.logger || null;
      this.now = opts.now || function () { return Date.now(); };
      this.active = new Map();
    }

    _num(value, fallback) {
      const n = Number(value);
      return Number.isFinite(n) ? n : fallback;
    }

    _int(value, fallback) {
      const n = this._num(value, fallback);
      return Math.trunc(n);
    }

    getRound(gameId) {
      const active = this.active.get(gameId);
      if (active) {
        return clone(active.round);
      }
      const raw = this.storage.getItem(KEYS.round(gameId));
      if (raw === null || raw === undefined) {
        return null;
      }
      if (typeof raw !== 'object' || typeof raw.roundId !== 'string' || !raw.roundId) {
        if (this.logger) {
          this.logger.warn('Повреждённый roundState — запись сброшена', gameId);
        }
        this.storage.removeItem(KEYS.round(gameId));
        return null;
      }
      return {
        gameId: gameId,
        roundId: raw.roundId,
        startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : new Date(this.now()).toISOString(),
        duration: Math.max(0, this._num(raw.duration, 0)),
        isFinished: raw.isFinished === true,
        finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
        score: Math.max(0, this._int(raw.score, 0)),
        quality: clamp(this._num(raw.quality, 0), 0, 100)
      };
    }

    getStat(gameId) {
      const active = this.active.get(gameId);
      if (active) {
        return clone(active.stat);
      }
      const raw = this.storage.getItem(KEYS.stat(gameId));
      if (raw === null || raw === undefined) {
        return null;
      }
      if (typeof raw !== 'object' || Array.isArray(raw)) {
        if (this.logger) {
          this.logger.warn('Повреждённый gameStat — запись сброшена', gameId);
        }
        this.storage.removeItem(KEYS.stat(gameId));
        return null;
      }
      return {
        gameId: gameId,
        lastRoundId: typeof raw.lastRoundId === 'string' ? raw.lastRoundId : null,
        rounds: Math.max(0, this._int(raw.rounds, 0)),
        firstRoundAt: typeof raw.firstRoundAt === 'string' ? raw.firstRoundAt : null,
        durationAll: Math.max(0, this._num(raw.durationAll, 0)),
        durationFinished: Math.max(0, this._num(raw.durationFinished, 0)),
        finished: Math.max(0, this._int(raw.finished, 0)),
        scoreAllRounds: Math.max(0, this._int(raw.scoreAllRounds, 0)),
        scoreAllFinished: Math.max(0, this._int(raw.scoreAllFinished, 0)),
        qualityAllRounds: Math.max(0, this._num(raw.qualityAllRounds, 0)),
        qualityFinishedRounds: Math.max(0, this._num(raw.qualityFinishedRounds, 0))
      };
    }

    getDetails(gameId) {
      const raw = this.storage.getItem(KEYS.details(gameId));
      if (raw === null || raw === undefined || typeof raw !== 'object' || Array.isArray(raw)) {
        return null;
      }
      return clone(raw);
    }

    _compute(base, round, finished) {
      const isFinished = finished === true && round.isFinished === true;
      return {
        gameId: round.gameId,
        lastRoundId: round.roundId,
        rounds: base.rounds + 1,
        firstRoundAt: base.firstRoundAt || round.startedAt,
        durationAll: base.durationAll + round.duration,
        durationFinished: base.durationFinished + (isFinished ? round.duration : 0),
        finished: base.finished + (isFinished ? 1 : 0),
        scoreAllRounds: base.scoreAllRounds + round.score,
        scoreAllFinished: base.scoreAllFinished + (isFinished ? round.score : 0),
        qualityAllRounds: base.qualityAllRounds + (isFinished ? round.quality : 0),
        qualityFinishedRounds: base.qualityFinishedRounds + (isFinished ? round.quality : 0)
      };
    }

    startRound(gameId, options) {
      const opts = options || {};
      const roundId = opts.roundId;
      const startedAt = opts.startedAt || new Date(this.now()).toISOString();
      if (!roundId) {
        throw new Error('roundId обязателен');
      }
      const previous = this.active.get(gameId);
      if (previous && !previous.finalized) {
        this.abortRound(gameId);
      }
      const stat = this.getStat(gameId) || defaultStat(gameId);
      const base = clone(stat);
      const round = {
        gameId: gameId,
        roundId: roundId,
        startedAt: startedAt,
        duration: 0,
        isFinished: false,
        finishedAt: null,
        score: 0,
        quality: 0
      };
      const newStat = this._compute(base, round, false);
      this.active.set(gameId, {
        base: base,
        round: round,
        stat: newStat,
        details: null,
        finalized: false
      });
      this.storage.setItem(KEYS.round(gameId), round);
      this.storage.setItem(KEYS.stat(gameId), newStat);
      this.storage.removeItem(KEYS.details(gameId));
      return clone(round);
    }

    updateRound(gameId, patch) {
      const active = this.active.get(gameId);
      if (!active || active.finalized) {
        if (this.logger) {
          this.logger.warn('Попытка обновить неактивный раунд', gameId);
        }
        return null;
      }
      const changes = patch || {};
      if (Object.prototype.hasOwnProperty.call(changes, 'duration')) {
        active.round.duration = Math.max(0, this._num(changes.duration, active.round.duration));
      }
      if (Object.prototype.hasOwnProperty.call(changes, 'score')) {
        active.round.score = Math.max(0, this._int(changes.score, active.round.score));
      }
      active.stat = this._compute(active.base, active.round, false);
      return { round: clone(active.round), stat: clone(active.stat) };
    }

    setDetails(gameId, details) {
      const active = this.active.get(gameId);
      if (!active || active.finalized) {
        return;
      }
      active.details = details === null || details === undefined ? null : clone(details);
    }

    persist(gameId) {
      const active = this.active.get(gameId);
      if (!active) {
        return false;
      }
      this.storage.setItem(KEYS.round(gameId), active.round);
      this.storage.setItem(KEYS.stat(gameId), active.stat);
      if (active.details !== null) {
        this.storage.setItem(KEYS.details(gameId), active.details);
      }
      return true;
    }

    finishRound(gameId, options) {
      const opts = options || {};
      const active = this.active.get(gameId);
      if (!active) {
        if (this.logger) {
          this.logger.warn('Завершение раунда без активного раунда', gameId);
        }
        return null;
      }
      if (active.finalized) {
        return clone(active.stat);
      }
      const quality = clamp(this._num(opts.quality, 0), 0, 100);
      active.round.isFinished = true;
      active.round.finishedAt = new Date(this.now()).toISOString();
      active.round.quality = quality;
      if (Object.prototype.hasOwnProperty.call(opts, 'details')) {
        active.details = opts.details === null || opts.details === undefined ? null : clone(opts.details);
      }
      active.stat = this._compute(active.base, active.round, true);
      active.finalized = true;
      this.persist(gameId);
      return clone(active.stat);
    }

    abortRound(gameId, options) {
      const opts = options || {};
      const active = this.active.get(gameId);
      if (!active) {
        if (this.logger) {
          this.logger.warn('Прерывание раунда без активного раунда', gameId);
        }
        return null;
      }
      if (active.finalized) {
        return clone(active.stat);
      }
      active.round.isFinished = false;
      active.round.finishedAt = null;
      active.round.quality = 0;
      if (Object.prototype.hasOwnProperty.call(opts, 'details')) {
        active.details = opts.details === null || opts.details === undefined ? null : clone(opts.details);
      }
      active.stat = this._compute(active.base, active.round, false);
      active.finalized = true;
      this.persist(gameId);
      return clone(active.stat);
    }

    recoverGame(gameId) {
      const round = this.getRound(gameId);
      let stat = this.getStat(gameId);

      if (!round && stat) {
        if (this.logger) {
          this.logger.warn('roundState отсутствует — статистика игры сброшена', gameId);
        }
        this.storage.removeItem(KEYS.stat(gameId));
        this.storage.removeItem(KEYS.details(gameId));
        return null;
      }
      if (!round) {
        return null;
      }
      if (!stat) {
        const base = defaultStat(gameId);
        const rebuilt = this._compute(base, round, round.isFinished);
        this.storage.setItem(KEYS.round(gameId), round);
        this.storage.setItem(KEYS.stat(gameId), rebuilt);
        return clone(rebuilt);
      }
      if (stat.lastRoundId !== round.roundId) {
        const rebuilt = this._compute(stat, round, round.isFinished);
        this.storage.setItem(KEYS.round(gameId), round);
        this.storage.setItem(KEYS.stat(gameId), rebuilt);
        return clone(rebuilt);
      }
      if (!round.isFinished) {
        const base = {
          gameId: gameId,
          lastRoundId: null,
          rounds: Math.max(0, stat.rounds - 1),
          firstRoundAt: stat.rounds > 1 ? stat.firstRoundAt : null,
          durationAll: Math.max(0, stat.durationAll - round.duration),
          durationFinished: stat.durationFinished,
          finished: stat.finished,
          scoreAllRounds: Math.max(0, stat.scoreAllRounds - round.score),
          scoreAllFinished: stat.scoreAllFinished,
          qualityAllRounds: Math.max(0, stat.qualityAllRounds - round.quality),
          qualityFinishedRounds: stat.qualityFinishedRounds
        };
        const interrupted = Object.assign({}, round, {
          isFinished: false,
          finishedAt: null,
          quality: 0
        });
        const finalStat = this._compute(base, interrupted, false);
        this.storage.setItem(KEYS.round(gameId), interrupted);
        this.storage.setItem(KEYS.stat(gameId), finalStat);
        if (this.logger) {
          this.logger.info('Незавершённый раунд после перезагрузки учтён как прерванный', gameId);
        }
        return clone(finalStat);
      }
      return clone(stat);
    }

    hasStat(gameId) {
      return this.getStat(gameId) !== null;
    }

    hasAnyStat(gameIds) {
      for (const gameId of gameIds || []) {
        if (this.hasStat(gameId)) {
          return true;
        }
      }
      return false;
    }

    getAllStats(gameIds) {
      const result = [];
      for (const gameId of gameIds || []) {
        const stat = this.getStat(gameId);
        if (stat) {
          result.push(stat);
        }
      }
      return result;
    }

    getOptions(gameId, gameDesc) {
      const desc = gameDesc || {};
      const optionDescs = Array.isArray(desc.options) ? desc.options : [];
      const stored = this.storage.getItem(KEYS.options(gameId));
      const storedValues = stored && Array.isArray(stored.values) ? stored.values : [];
      const map = new Map();
      for (const item of storedValues) {
        if (item && typeof item.code === 'string') {
          map.set(item.code, item.value);
        }
      }
      const values = [];
      for (const option of optionDescs) {
        if (!option || typeof option.code !== 'string') {
          continue;
        }
        const value = this._normalizeOptionValue(option, map.get(option.code));
        values.push({ code: option.code, value: value });
      }
      return values;
    }

    _normalizeOptionValue(option, value) {
      const type = option.type || 'bool';
      if (type === 'bool') {
        if (typeof value === 'boolean') {
          return value;
        }
        return option.default === true;
      }
      if (type === 'range') {
        const range = Array.isArray(option.range) && option.range.length === 2
          ? [Number(option.range[0]), Number(option.range[1])]
          : [0, 1];
        const min = Number.isFinite(range[0]) ? range[0] : 0;
        const max = Number.isFinite(range[1]) ? range[1] : 1;
        const candidate = Number(value);
        if (value !== undefined && value !== null && Number.isFinite(candidate) && candidate >= min && candidate <= max) {
          return candidate;
        }
        const fallback = Number(option.default);
        if (Number.isFinite(fallback) && fallback >= min && fallback <= max) {
          return fallback;
        }
        return min;
      }
      if (type === 'list') {
        const list = Array.isArray(option.options) ? option.options.map(String) : [];
        if (value !== undefined && value !== null && list.indexOf(String(value)) !== -1) {
          return String(value);
        }
        if (option.default !== undefined && option.default !== null && list.indexOf(String(option.default)) !== -1) {
          return String(option.default);
        }
        return list.length > 0 ? list[0] : '';
      }
      return value === undefined ? null : value;
    }

    saveOptions(gameId, values) {
      const list = Array.isArray(values) ? values : [];
      const clean = [];
      for (const item of list) {
        if (item && typeof item.code === 'string') {
          clean.push({ code: item.code, value: item.value });
        }
      }
      this.storage.setItem(KEYS.options(gameId), { gameId: gameId, values: clean });
      return clean;
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.StatsManager = StatsManager;
  global.VNIM.STATS_KEYS = KEYS;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { StatsManager: StatsManager, KEYS: KEYS };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
