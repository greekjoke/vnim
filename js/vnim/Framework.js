(function (global) {
  'use strict';

  class Framework {
    constructor() {
      this.logger = new global.VNIM.Logger('[VNIM]');
      this.bus = new global.VNIM.EventBus(this.logger);
      this.storage = new global.VNIM.Storage({ logger: this.logger });
      this.stats = new global.VNIM.StatsManager({ storage: this.storage, logger: this.logger });
      this.tabGuard = new global.VNIM.TabGuard({ storage: this.storage, logger: this.logger });
      this.ui = new global.VNIM.UI({ document: document, logger: this.logger });
      this.registry = null;
      this.controller = null;
      this.router = null;
      this.currentGameId = null;
      this._pendingStart = null;
      this._appStarted = false;
      this._listenersBound = false;
    }

    async boot() {
      this._bindTabGuard();
      const primary = await this.tabGuard.start();
      if (primary) {
        this._startApp();
      } else {
        this.ui.showBlocked();
      }
    }

    _bindTabGuard() {
      const self = this;
      this.tabGuard.on('blocked', function () {
        self.ui.showBlocked();
      });
      this.tabGuard.on('activated', function () {
        if (!self._appStarted) {
          self._startApp();
        } else {
          self.ui.hideBlocked();
          if (self.controller && self.controller.state === 'paused' && !self.controller.pausedByVisibility) {
            self.controller.resume();
          }
        }
      });
      this.tabGuard.on('lost', function () {
        if (self.controller && self.controller.state === 'running') {
          self.controller.pause();
        }
        self.ui.showBlocked();
      });
    }

    _startApp() {
      if (this._appStarted) {
        this.ui.hideBlocked();
        return;
      }
      this._appStarted = true;
      this.ui.hideBlocked();
      const VNIM = global.VNIM;
      this.resources = new VNIM.BrowserResources(document, this.logger);
      this.registry = new VNIM.GameRegistry({
        logger: this.logger,
        resources: this.resources
      });
      for (const registration of VNIM.registrations || []) {
        this.registry.join(registration.gameId, registration.descriptor);
      }
      for (const desc of this.registry.list()) {
        this.stats.recoverGame(desc.gameId);
      }
      this.controller = new VNIM.RoundController({
        stats: this.stats,
        registry: this.registry,
        logger: this.logger,
        bus: this.bus
      });
      this.registry.setHost(this.controller.host);
      this._bindRoundEvents();
      this.router = new VNIM.Router({
        location: location,
        history: history,
        logger: this.logger,
        onRouteChange: (route, meta) => this._handleRoute(route, meta)
      });
      this.router.setGuard((route, meta) => this._guardNavigation(route, meta));
      this._bindGlobalListeners();
      this.router.start();
      this.logger.info('Приложение запущено');
    }

    _bindRoundEvents() {
      const self = this;
      this.bus.on('round:started', function (snap) {
        self.ui.updateTopbar(snap.score, snap.duration);
      });
      this.bus.on('round:tick', function (snap) {
        self.ui.updateTopbar(snap.score, snap.duration);
      });
      this.bus.on('round:score', function (snap) {
        self.ui.updateTopbar(snap.score, snap.duration);
      });
      this.bus.on('round:confirm', function () {
        self.ui.showConfirm({
          onYes: function () {
            self.ui.hideConfirm();
            self.controller.confirmAbort();
          },
          onNo: function () {
            self.ui.hideConfirm();
            self.controller.cancelAbort();
          }
        });
      });
      this.bus.on('round:resumed', function () {
        self.ui.hideConfirm();
      });
      this.bus.on('round:outro', function () {
        self.ui.hideConfirm();
        self.ui.showOutro();
      });
      this.bus.on('round:exited', function (payload) {
        self.ui.hideConfirm();
        self.ui.hideOutro();
        if (payload.reason === 'finished') {
          self.currentGameId = null;
          self.router.navigate('#' + payload.gameId + '/stats');
        } else {
          self.router.navigate('#' + payload.gameId);
        }
      });
    }

    _guardNavigation(route, meta) {
      const state = this.controller.state;
      if (state === 'outro') {
        return true;
      }
      if (state === 'running' || state === 'paused') {
        if (meta.source === 'back' || meta.source === 'popstate' || meta.source === 'hashchange') {
          this.controller.requestAbort(meta.source === 'popstate' ? 'browser-back' : 'back');
          return true;
        }
      }
      if (state === 'confirm') {
        if (meta.source === 'back' || meta.source === 'popstate' || meta.source === 'hashchange') {
          return true;
        }
      }
      return false;
    }

    _bindGlobalListeners() {
      if (this._listenersBound) {
        return;
      }
      this._listenersBound = true;
      const self = this;
      window.addEventListener('popstate', function (event) {
        self.router.handlePopState(event);
      });
      window.addEventListener('hashchange', function () {
        self.router.handleHashChange();
      });
      window.addEventListener('keydown', function (event) {
        self._onKeyDown(event);
      });
      window.addEventListener('keyup', function (event) {
        self._onKeyUp(event);
      });
      document.addEventListener('visibilitychange', function () {
        self.controller.handleVisibilityChange(document.hidden === true);
      });
      window.addEventListener('resize', function () {
        self.controller.viewSizeUpdate(window.innerWidth, window.innerHeight);
      });
      const releaseTab = function () {
        try {
          self.tabGuard.stop();
        } catch (error) {
          // блокировка уже снята
        }
      };
      window.addEventListener('pagehide', releaseTab);
      window.addEventListener('beforeunload', releaseTab);
      const stage = document.getElementById('game-stage');
      stage.addEventListener('pointerdown', function (event) {
        if (self.controller.state !== 'running') {
          return;
        }
        const rect = stage.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) {
          return;
        }
        const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
        const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
        event.preventDefault();
        self.controller.playerClick(x, y);
      });
      document.getElementById('topbar-back').addEventListener('click', function () {
        self.router.goBack();
      });
    }

    _onKeyDown(event) {
      const state = this.controller.state;
      if (event.code === 'Escape' || event.key === 'Escape') {
        if (state === 'outro') {
          event.preventDefault();
          return;
        }
        if (state === 'confirm') {
          event.preventDefault();
          this.controller.cancelAbort();
          return;
        }
        if (state === 'running' || state === 'paused') {
          event.preventDefault();
          this.controller.requestAbort('escape');
          return;
        }
        if (this.router.current && this.router.current.name !== 'main') {
          event.preventDefault();
          this.router.goBack();
        }
        return;
      }
      if ((event.code === 'Space' || event.key === ' ') && state === 'running') {
        event.preventDefault();
      }
    }

    _onKeyUp(event) {
      const state = this.controller.state;
      if (event.code === 'Space' || event.key === ' ') {
        if (state === 'running') {
          event.preventDefault();
          this.controller.playerKeyUp('Space');
        }
      }
    }

    _handleRoute(route, meta) {
      try {
        if (route.name === 'table') {
          if (this.controller.state === 'idle' && this._pendingStart !== route.gameId) {
            this.router.navigate('#' + route.gameId);
            return;
          }
          this.ui.showTable();
          return;
        }
        if (this.currentGameId && this.currentGameId !== route.gameId && this.controller.state === 'idle') {
          const previous = this.currentGameId;
          this.currentGameId = null;
          this.registry.unload(previous);
        }
        if (route.name === 'main') {
          this._renderMain();
          return;
        }
        if (route.name === 'summary') {
          this._renderSummary();
          return;
        }
        if (!this.registry.has(route.gameId)) {
          this.router.navigate('#main-menu');
          return;
        }
        this._enterGameRoute(route);
      } catch (error) {
        this.logger.error('Ошибка отрисовки экрана', error);
      }
    }

    async _enterGameRoute(route) {
      const gameId = route.gameId;
      if (route.name === 'stats') {
        this.currentGameId = gameId;
        this._renderGameStats(gameId);
        return;
      }
      if (!this.registry.isLoaded(gameId)) {
        const instance = await this.registry.load(gameId);
        if (!instance) {
          if (this.router.current && this.router.current.gameId === gameId) {
            this.router.navigate('#main-menu');
          }
          return;
        }
      }
      const current = this.router.current;
      if (!current || current.gameId !== gameId || current.hash !== route.hash) {
        return;
      }
      this.currentGameId = gameId;
      if (route.name === 'game') {
        this._renderGameMenu(gameId);
      } else if (route.name === 'settings') {
        this._renderSettings(gameId);
      } else if (route.name === 'stats') {
        this._renderGameStats(gameId);
      }
    }

    _renderMain() {
      const games = this.registry.list();
      const ids = games.map(function (game) { return game.gameId; });
      this.ui.showMain({
        games: games,
        hasStats: this.stats.hasAnyStat(ids),
        onSelectGame: (gameId) => this.router.navigate('#' + gameId),
        onStats: () => this.router.navigate('#stats')
      });
    }

    _renderGameMenu(gameId) {
      const desc = this.registry.get(gameId);
      this.ui.showGame({
        desc: desc,
        hasStats: this.stats.hasStat(gameId),
        onStart: () => this._startGame(gameId),
        onSettings: () => this.router.navigate('#' + gameId + '/settings'),
        onStats: () => this.router.navigate('#' + gameId + '/stats'),
        onBack: () => this.router.goBack()
      });
    }

    _renderSettings(gameId) {
      const desc = this.registry.get(gameId);
      this.ui.showSettings({
        desc: desc,
        values: this.stats.getOptions(gameId, desc),
        onChange: function (code, value) {
          const current = this.stats.getOptions(gameId, desc);
          const next = current.map(function (item) {
            return item.code === code ? { code: code, value: value } : item;
          });
          this.stats.saveOptions(gameId, next);
        }.bind(this),
        onBack: () => this.router.goBack()
      });
    }

    _renderGameStats(gameId) {
      const desc = this.registry.get(gameId);
      this.ui.showGameStats({
        desc: desc,
        stat: this.stats.getStat(gameId),
        round: this.stats.getRound(gameId),
        details: this.stats.getDetails(gameId),
        onBack: () => this.router.goBack()
      });
    }

    _renderSummary() {
      const entries = [];
      for (const desc of this.registry.list()) {
        const stat = this.stats.getStat(desc.gameId);
        if (stat) {
          entries.push({ desc: desc, stat: stat });
        }
      }
      this.ui.showSummary({
        entries: entries,
        onBack: () => this.router.goBack()
      });
    }

    _startGame(gameId) {
      if (this.controller.state !== 'idle') {
        return;
      }
      const desc = this.registry.get(gameId);
      if (!desc) {
        return;
      }
      const options = this.stats.getOptions(gameId, desc);
      this._pendingStart = gameId;
      const navigated = this.router.navigate('#' + gameId + '/table');
      this._pendingStart = null;
      if (!navigated) {
        return;
      }
      const started = this.controller.start(gameId, options);
      if (!started) {
        this.router.navigate('#' + gameId);
      }
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.Framework = Framework;

  if (typeof document !== 'undefined') {
    const boot = function () {
      const framework = new global.VNIM.Framework();
      global.VNIM.app = framework;
      framework.boot();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Framework: Framework };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
