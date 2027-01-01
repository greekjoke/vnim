(function (global) {
  'use strict';

  const OWNER_KEY = 'tabGuard:owner';

  function generateTabId() {
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  class TabGuard {
    constructor(options) {
      const opts = options || {};
      this.storage = opts.storage || null;
      this.logger = opts.logger || null;
      this.channelFactory = opts.channelFactory || function (name) {
        if (typeof BroadcastChannel !== 'undefined') {
          return new BroadcastChannel(name);
        }
        return null;
      };
      this.channelName = opts.channelName || 'vnim:tab-guard';
      this.tabId = opts.tabId || generateTabId();
      this.heartbeatMs = opts.heartbeatMs || 1000;
      this.timeoutMs = opts.timeoutMs || 60000;
      this.probeMs = opts.probeMs || 120;
      this.claimWaitMs = opts.claimWaitMs || 60;
      this.retryMs = opts.retryMs || 2000;
      this.now = opts.now || function () { return Date.now(); };
      this.setTimeoutFn = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
      this.clearTimeoutFn = opts.clearTimeout || function (id) { clearTimeout(id); };
      this.setIntervalFn = opts.setInterval || function (fn, ms) { return setInterval(fn, ms); };
      this.clearIntervalFn = opts.clearInterval || function (id) { clearInterval(id); };

      this.channel = null;
      this.isPrimary = false;
      this.started = false;
      this.stopped = false;
      this._handlers = { activated: [], blocked: [], lost: [] };
      this._timers = new Set();
      this._heartbeatTimer = null;
      this._retryTimer = null;
      this._probes = [];
      this._claiming = false;
      this._lostElection = false;
      this._candidateTs = 0;
    }

    on(event, handler) {
      if (this._handlers[event] && typeof handler === 'function') {
        this._handlers[event].push(handler);
      }
      return this;
    }

    _emit(event, payload) {
      const list = this._handlers[event] || [];
      for (const handler of list.slice()) {
        try {
          handler(payload);
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка обработчика TabGuard', error);
          }
        }
      }
    }

    _delay(ms) {
      const self = this;
      return new Promise(function (resolve) {
        const id = self.setTimeoutFn(function () {
          self._timers.delete(id);
          resolve();
        }, ms);
        self._timers.add(id);
      });
    }

    _clearTimer(id) {
      if (id === null || id === undefined) {
        return;
      }
      this._timers.delete(id);
      this.clearTimeoutFn(id);
    }

    _hasSharedStorage() {
      return !!(this.storage && this.storage.isPersistent);
    }

    _readOwner() {
      if (!this.storage) {
        return null;
      }
      const owner = this.storage.getItem(OWNER_KEY);
      if (!owner || typeof owner !== 'object' || typeof owner.tabId !== 'string') {
        return null;
      }
      return owner;
    }

    _isFresh(owner) {
      if (!owner) {
        return false;
      }
      const age = this.now() - Number(owner.ts || 0);
      return age >= 0 && age < this.timeoutMs;
    }

    _writeOwner() {
      if (this.storage) {
        this.storage.setItem(OWNER_KEY, { tabId: this.tabId, ts: this.now() });
      }
    }

    _post(message) {
      if (!this.channel) {
        return;
      }
      try {
        this.channel.postMessage(Object.assign({ from: this.tabId }, message));
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Не удалось отправить сообщение другим вкладкам', error);
        }
      }
    }

    _onMessage(message) {
      if (!message || typeof message !== 'object' || message.from === this.tabId) {
        return;
      }
      if (message.type === 'PING') {
        if (this.isPrimary) {
          this._post({ type: 'ACTIVE' });
        }
      } else if (message.type === 'ACTIVE') {
        const probes = this._probes;
        this._probes = [];
        for (const probe of probes) {
          if (!probe.done) {
            probe.done = true;
            probe.resolve(true);
          }
        }
      } else if (message.type === 'CLAIM') {
        if (this._claiming && !this.isPrimary) {
          const otherTs = Number(message.ts || 0);
          if (otherTs < this._candidateTs || (otherTs === this._candidateTs && message.from < this.tabId)) {
            this._lostElection = true;
          }
        }
      } else if (message.type === 'RELEASED') {
        if (!this.isPrimary) {
          this._tryTakeover();
        }
      }
    }

    _probe() {
      const self = this;
      return new Promise(function (resolve) {
        const entry = { done: false, resolve: resolve };
        self._probes.push(entry);
        self._post({ type: 'PING' });
        self._delay(self.probeMs).then(function () {
          if (entry.done) {
            return;
          }
          entry.done = true;
          self._probes = self._probes.filter(function (item) { return item !== entry; });
          resolve(false);
        });
      });
    }

    async _tryClaim() {
      const shared = this._hasSharedStorage();
      if (shared) {
        const owner = this._readOwner();
        const other = owner && owner.tabId !== this.tabId ? owner : null;
        if (other && this._isFresh(other)) {
          if (this.channel) {
            const alive = await this._probe();
            if (alive) {
              return false;
            }
            // Владелец не отвечает на PING — считаем блокировку устаревшей
            // (например, вкладка была перезагружена или аварийно закрыта).
          } else {
            return false;
          }
        }
        if (other && !this._isFresh(other) && this.channel) {
          const alive = await this._probe();
          if (alive) {
            return false;
          }
        }
        this._writeOwner();
        await this._delay(this.claimWaitMs);
        const check = this._readOwner();
        if (check && check.tabId !== this.tabId) {
          return false;
        }
        return true;
      }

      // Нет общего хранилища: выборы через BroadcastChannel.
      if (!this.channel) {
        return true;
      }
      let alive = await this._probe();
      if (alive) {
        return false;
      }
      this._claiming = true;
      this._lostElection = false;
      this._candidateTs = this.now();
      this._post({ type: 'CLAIM', ts: this._candidateTs });
      await this._delay(this.claimWaitMs);
      this._claiming = false;
      if (this._lostElection) {
        return false;
      }
      alive = await this._probe();
      if (alive) {
        return false;
      }
      return true;
    }

    async start() {
      if (this.started) {
        return this.isPrimary;
      }
      this.started = true;
      this.stopped = false;
      try {
        this.channel = this.channelFactory(this.channelName);
      } catch (error) {
        this.channel = null;
        if (this.logger) {
          this.logger.warn('BroadcastChannel недоступен', error);
        }
      }
      if (this.channel) {
        const self = this;
        this.channel.onmessage = function (event) {
          self._onMessage(event && event.data);
        };
      }

      if (!this._hasSharedStorage() && !this.channel) {
        if (this.logger) {
          this.logger.warn('Защита от нескольких вкладок недоступна — приложение работает без блокировки');
        }
        this.isPrimary = true;
        this._startPrimaryLoops();
        this._emit('activated');
        return true;
      }

      const primary = await this._tryClaim();
      if (this.stopped) {
        return false;
      }
      if (primary) {
        this.isPrimary = true;
        this._startPrimaryLoops();
        this._emit('activated');
      } else {
        this.isPrimary = false;
        this._startSecondaryLoop();
        this._emit('blocked');
      }
      return this.isPrimary;
    }

    _startPrimaryLoops() {
      const self = this;
      if (this._heartbeatTimer !== null) {
        return;
      }
      this._writeOwner();
      this._heartbeatTimer = this.setIntervalFn(function () {
        self._heartbeat();
      }, this.heartbeatMs);
    }

    _stopPrimaryLoops() {
      if (this._heartbeatTimer !== null) {
        this.clearIntervalFn(this._heartbeatTimer);
        this._heartbeatTimer = null;
      }
    }

    _startSecondaryLoop() {
      const self = this;
      if (this._retryTimer !== null) {
        return;
      }
      this._retryTimer = this.setIntervalFn(function () {
        self._tryTakeover();
      }, this.retryMs);
    }

    _stopSecondaryLoop() {
      if (this._retryTimer !== null) {
        this.clearIntervalFn(this._retryTimer);
        this._retryTimer = null;
      }
    }

    async _tryTakeover() {
      if (this.isPrimary || this.stopped || this._claiming) {
        return;
      }
      this._claiming = true;
      let primary = false;
      try {
        primary = await this._tryClaim();
      } finally {
        this._claiming = false;
      }
      if (!primary || this.stopped) {
        return;
      }
      this._stopSecondaryLoop();
      this.isPrimary = true;
      this._startPrimaryLoops();
      if (this.logger) {
        this.logger.info('Вкладка стала активной');
      }
      this._emit('activated');
    }

    async _heartbeat() {
      if (!this.isPrimary || this.stopped) {
        return;
      }
      if (!this._hasSharedStorage()) {
        return;
      }
      const owner = this._readOwner();
      if (owner && owner.tabId !== this.tabId) {
        if (this._isFresh(owner)) {
          if (this.channel) {
            const alive = await this._probe();
            if (alive) {
              this._stepDown();
              return;
            }
          }
          return;
        }
        this._writeOwner();
        return;
      }
      this._writeOwner();
    }

    _stepDown() {
      if (!this.isPrimary) {
        return;
      }
      this.isPrimary = false;
      this._stopPrimaryLoops();
      if (this.logger) {
        this.logger.warn('Вкладка потеряла активность: приложение открыто в другой вкладке');
      }
      this._startSecondaryLoop();
      this._emit('lost');
      this._emit('blocked');
    }

    stop() {
      this.stopped = true;
      this.started = false;
      this._stopPrimaryLoops();
      this._stopSecondaryLoop();
      for (const id of Array.from(this._timers)) {
        this._clearTimer(id);
      }
      this._timers.clear();
      this._probes = [];
      if (this.isPrimary) {
        const owner = this._readOwner();
        if (!owner || owner.tabId === this.tabId) {
          if (this.storage) {
            this.storage.removeItem(OWNER_KEY);
          }
        }
        this._post({ type: 'RELEASED' });
      }
      this.isPrimary = false;
      if (this.channel) {
        try {
          this.channel.close();
        } catch (error) {
          // канал уже закрыт
        }
        this.channel = null;
      }
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.TabGuard = TabGuard;
  global.VNIM.TAB_GUARD_OWNER_KEY = OWNER_KEY;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { TabGuard: TabGuard, OWNER_KEY: OWNER_KEY };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
