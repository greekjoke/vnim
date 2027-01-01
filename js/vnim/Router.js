(function (global) {
  'use strict';

  const SCREENS = ['settings', 'stats', 'table'];

  function normalizeHash(hash) {
    if (typeof hash !== 'string') {
      return '';
    }
    return hash.replace(/^#/, '').trim();
  }

  function parseHash(hash) {
    const value = normalizeHash(hash);
    if (!value || value === 'main-menu') {
      return { name: 'main', gameId: null, screen: null, hash: '#main-menu' };
    }
    if (value === 'stats') {
      return { name: 'summary', gameId: null, screen: null, hash: '#stats' };
    }
    const parts = value.split('/');
    if (parts.length > 2 || !parts[0]) {
      return { name: 'main', gameId: null, screen: null, hash: '#main-menu', invalid: true };
    }
    const gameId = parts[0];
    if (gameId === 'main-menu' || gameId === 'stats') {
      return { name: 'main', gameId: null, screen: null, hash: '#main-menu', invalid: true };
    }
    if (parts.length === 1) {
      return { name: 'game', gameId: gameId, screen: null, hash: '#' + gameId };
    }
    const screen = parts[1];
    if (SCREENS.indexOf(screen) === -1) {
      return { name: 'main', gameId: null, screen: null, hash: '#main-menu', invalid: true };
    }
    return { name: screen, gameId: gameId, screen: screen, hash: '#' + gameId + '/' + screen };
  }

  function buildHash(route) {
    if (!route || route.name === 'main') {
      return '#main-menu';
    }
    if (route.name === 'summary') {
      return '#stats';
    }
    if (!route.gameId) {
      return '#main-menu';
    }
    if (route.name === 'game') {
      return '#' + route.gameId;
    }
    if (SCREENS.indexOf(route.name) !== -1) {
      return '#' + route.gameId + '/' + route.name;
    }
    return '#main-menu';
  }

  function parentRoute(route) {
    if (!route || route.name === 'main') {
      return null;
    }
    if (route.name === 'summary') {
      return parseHash('#main-menu');
    }
    if (route.name === 'game') {
      return parseHash('#main-menu');
    }
    return parseHash('#' + route.gameId);
  }

  class Router {
    constructor(options) {
      const opts = options || {};
      this.location = opts.location || (typeof location !== 'undefined' ? location : null);
      this.history = opts.history || (typeof history !== 'undefined' ? history : null);
      this.logger = opts.logger || null;
      this.onRouteChange = opts.onRouteChange || function () {};
      this.guard = null;
      this.current = null;
      this._started = false;
    }

    _state(hash) {
      return { __vnim: true, hash: hash };
    }

    start() {
      if (this._started) {
        return this.current;
      }
      this._started = true;
      const initial = parseHash(this.location ? this.location.hash : '');
      this.current = initial;
      this._replace(initial.hash);
      this._pushSentinel();
      this._notify(initial, true);
      return initial;
    }

    _pushSentinel() {
      if (!this.history || typeof this.history.pushState !== 'function') {
        return;
      }
      try {
        const hash = this.location ? this.location.hash : '#main-menu';
        this.history.pushState({ __vnim: true, hash: hash, sentinel: true }, '', hash);
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Не удалось добавить запись истории', error);
        }
      }
    }

    _replace(hash) {
      if (!this.history) {
        return;
      }
      try {
        if (this.location && this.location.hash === hash && this.history.state &&
            this.history.state.__vnim === true && this.history.state.hash === hash) {
          return;
        }
        this.history.replaceState(this._state(hash), '', hash);
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Не удалось изменить хеш через replaceState', error);
        }
        if (this.location) {
          this.location.hash = hash;
        }
      }
    }

    _notify(route, isInitial) {
      try {
        this.onRouteChange(route, { initial: isInitial === true });
      } catch (error) {
        if (this.logger) {
          this.logger.error('Ошибка обработки маршрута', route, error);
        }
      }
    }

    setGuard(guard) {
      this.guard = typeof guard === 'function' ? guard : null;
    }

    navigate(hash, options) {
      const opts = options || {};
      const route = parseHash(hash);
      if (this.guard && this.guard(route, { source: 'navigate' })) {
        return false;
      }
      this.current = route;
      if (opts.push) {
        if (this.history && typeof this.history.pushState === 'function') {
          this.history.pushState(this._state(route.hash), '', route.hash);
          this._pushSentinel();
        } else {
          this._replace(route.hash);
          this._pushSentinel();
        }
      } else {
        this._replace(route.hash);
        this._pushSentinel();
      }
      this._notify(route, false);
      return true;
    }

    goBack() {
      if (!this.current || this.current.name === 'main') {
        return false;
      }
      if (this.guard && this.guard(this.current, { source: 'back' })) {
        return false;
      }
      const parent = parentRoute(this.current);
      if (!parent) {
        return false;
      }
      this.current = parent;
      this._replace(parent.hash);
      this._pushSentinel();
      this._notify(parent, false);
      return true;
    }

    handlePopState(event) {
      if (!this.current) {
        return;
      }
      const state = event ? event.state : (this.history ? this.history.state : null);
      const isBrowserBack = !!(state && state.__vnim === true);

      if (!isBrowserBack) {
        // Внешний переход (адресная строка, ссылка, location.hash) — открываем
        // указанный маршрут, а не поднимаемся по дереву.
        const target = this.location ? parseHash(this.location.hash) : null;
        if (target && target.hash !== this.current.hash) {
          if (this.guard && this.guard(target, { source: 'popstate' })) {
            this._replace(this.current.hash);
            this._pushSentinel();
            return;
          }
          this.current = target;
          this._replace(target.hash);
          this._pushSentinel();
          this._notify(target, false);
        }
        return;
      }

      // Браузерная кнопка «Назад»: поднимаемся по дереву от текущего экрана.
      if (this.guard && this.guard(this.current, { source: 'popstate' })) {
        this._replace(this.current.hash);
        this._pushSentinel();
        return;
      }
      if (this.current.name === 'main') {
        this._replace('#main-menu');
        this._pushSentinel();
        return;
      }
      const parent = parentRoute(this.current);
      if (!parent) {
        this._replace('#main-menu');
        this._pushSentinel();
        return;
      }
      this.current = parent;
      this._replace(parent.hash);
      this._pushSentinel();
      this._notify(parent, false);
    }

    handleHashChange() {
      if (!this.current || !this.location) {
        return;
      }
      const route = parseHash(this.location.hash);
      if (route.hash === this.current.hash) {
        return;
      }
      if (this.guard && this.guard(route, { source: 'hashchange' })) {
        this._replace(this.current.hash);
        this._pushSentinel();
        return;
      }
      this.current = route;
      this._replace(route.hash);
      this._pushSentinel();
      this._notify(route, false);
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.Router = Router;
  global.VNIM.parseHash = parseHash;
  global.VNIM.buildHash = buildHash;
  global.VNIM.parentRoute = parentRoute;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      Router: Router,
      parseHash: parseHash,
      buildHash: buildHash,
      parentRoute: parentRoute
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
