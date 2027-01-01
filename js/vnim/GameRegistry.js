(function (global) {
  'use strict';

  const DEFAULT_OPTION_TYPES = ['range', 'list', 'bool'];

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validateDescriptor(gameId, descriptor) {
    const errors = [];
    if (typeof gameId !== 'string' || !/^[a-z0-9][a-z0-9-]*$/i.test(gameId)) {
      errors.push('gameId должен быть непустой строкой из латинских букв, цифр и дефиса');
    }
    if (!isObject(descriptor)) {
      errors.push('описатель игры должен быть объектом');
      return errors;
    }
    if (descriptor.gameId !== gameId) {
      errors.push('gameId в описателе не совпадает с переданным');
    }
    if (typeof descriptor.title !== 'string' || !descriptor.title.trim()) {
      errors.push('title должен быть непустой строкой');
    }
    if (descriptor.description !== undefined && typeof descriptor.description !== 'string') {
      errors.push('description должен быть строкой');
    }
    if (descriptor.styles !== undefined && typeof descriptor.styles !== 'boolean') {
      errors.push('styles должен быть булевым');
    }
    if (descriptor.options !== undefined) {
      if (!Array.isArray(descriptor.options)) {
        errors.push('options должен быть массивом');
      } else {
        const codes = new Set();
        for (const option of descriptor.options) {
          if (!isObject(option) || typeof option.code !== 'string' || !option.code) {
            errors.push('опция должна иметь строковый code');
            continue;
          }
          if (codes.has(option.code)) {
            errors.push('повторяющийся код опции: ' + option.code);
          }
          codes.add(option.code);
          const type = option.type || 'bool';
          if (DEFAULT_OPTION_TYPES.indexOf(type) === -1) {
            errors.push('неизвестный тип опции ' + option.code + ': ' + type);
          }
          if (type === 'range' && (!Array.isArray(option.range) || option.range.length !== 2 ||
              !Number.isFinite(Number(option.range[0])) || !Number.isFinite(Number(option.range[1])) ||
              Number(option.range[0]) > Number(option.range[1]))) {
            errors.push('некорректный range у опции ' + option.code);
          }
          if (type === 'list' && (!Array.isArray(option.options) || option.options.length === 0)) {
            errors.push('некорректный options у опции ' + option.code);
          }
        }
      }
    }
    if (descriptor.custom !== undefined && !isObject(descriptor.custom)) {
      errors.push('custom должен быть объектом');
    }
    return errors;
  }

  function normalizeDescriptor(gameId, descriptor) {
    const copy = JSON.parse(JSON.stringify(descriptor));
    copy.gameId = gameId;
    copy.title = copy.title.trim();
    if (typeof copy.description !== 'string') {
      copy.description = '';
    }
    copy.styles = copy.styles === true;
    copy.options = Array.isArray(copy.options) ? copy.options : [];
    copy.custom = isObject(copy.custom) ? copy.custom : {};
    return copy;
  }

  class BrowserResources {
    constructor(documentRef, logger) {
      this.document = documentRef;
      this.logger = logger || null;
    }

    loadScript(url) {
      const self = this;
      return new Promise(function (resolve, reject) {
        const el = self.document.createElement('script');
        el.src = url;
        el.async = false;
        el.setAttribute('data-vnim-resource', url);
        el.onload = function () {
          resolve();
        };
        el.onerror = function () {
          reject(new Error('Не удалось загрузить скрипт ' + url));
        };
        self.document.head.appendChild(el);
      });
    }

    loadStyle(url) {
      const self = this;
      return new Promise(function (resolve, reject) {
        const el = self.document.createElement('link');
        el.rel = 'stylesheet';
        el.href = url;
        el.setAttribute('data-vnim-resource', url);
        el.onload = function () {
          resolve();
        };
        el.onerror = function () {
          reject(new Error('Не удалось загрузить стиль ' + url));
        };
        self.document.head.appendChild(el);
      });
    }

    remove(url) {
      if (!this.document) {
        return;
      }
      const nodes = this.document.querySelectorAll('[data-vnim-resource]');
      for (const node of Array.from(nodes)) {
        if (node.getAttribute('data-vnim-resource') === url) {
          node.remove();
        }
      }
    }
  }

  class GameRegistry {
    constructor(options) {
      const opts = options || {};
      this.logger = opts.logger || null;
      this.resources = opts.resources || null;
      this.gamesStore = opts.gamesStore || {};
      this.order = [];
      this.descriptors = new Map();
      this.failed = new Set();
      this.loaded = new Map();
      this.host = opts.host || null;
    }

    setHost(host) {
      this.host = host;
    }

    join(gameId, descriptor) {
      const errors = validateDescriptor(gameId, descriptor);
      if (errors.length > 0) {
        if (this.logger) {
          this.logger.error('Игра «' + gameId + '» не подключена: ' + errors.join('; '));
        }
        return false;
      }
      if (this.descriptors.has(gameId)) {
        if (this.logger) {
          this.logger.warn('Игра «' + gameId + '» уже подключена — повторное подключение проигнорировано');
        }
        return false;
      }
      const normalized = normalizeDescriptor(gameId, descriptor);
      this.descriptors.set(gameId, normalized);
      this.order.push(gameId);
      if (this.logger) {
        this.logger.info('Игра подключена: ' + gameId);
      }
      return true;
    }

    list() {
      const self = this;
      return this.order
        .filter(function (gameId) { return !self.failed.has(gameId); })
        .map(function (gameId) { return self.descriptors.get(gameId); });
    }

    has(gameId) {
      return this.descriptors.has(gameId) && !this.failed.has(gameId);
    }

    get(gameId) {
      return this.descriptors.get(gameId) || null;
    }

    isLoaded(gameId) {
      return this.loaded.has(gameId);
    }

    getInstance(gameId) {
      return this.loaded.get(gameId) || null;
    }

    _scriptUrl(desc) {
      return desc.custom && desc.custom.script ? desc.custom.script : 'js/games/' + desc.gameId + '.js';
    }

    _styleUrl(desc) {
      return desc.custom && desc.custom.style ? desc.custom.style : 'css/games/' + desc.gameId + '.css';
    }

    async load(gameId) {
      if (!this.has(gameId)) {
        return null;
      }
      if (this.loaded.has(gameId)) {
        return this.loaded.get(gameId);
      }
      const desc = this.descriptors.get(gameId);
      const scriptUrl = this._scriptUrl(desc);
      const styleUrl = this._styleUrl(desc);
      const registered = [];
      try {
        if (desc.styles) {
          await this.resources.loadStyle(styleUrl);
        }
        await this.resources.loadScript(scriptUrl);
        const factories = (global.VNIM && global.VNIM.gameFactories) || {};
        const factory = factories[gameId];
        if (typeof factory !== 'function') {
          throw new Error('Скрипт игры не зарегистрировал фабрику «' + gameId + '»');
        }
        const instance = factory(this.host);
        if (!isObject(instance) && typeof instance !== 'object') {
          throw new Error('Фабрика игры вернула некорректный объект');
        }
        if (typeof instance.init === 'function') {
          await instance.init();
        }
        this.loaded.set(gameId, instance);
        registered.push(gameId);
        if (this.logger) {
          this.logger.info('Игра загружена: ' + gameId);
        }
        return instance;
      } catch (error) {
        if (this.logger) {
          this.logger.error('Ошибка загрузки игры «' + gameId + '» — игра пропущена', error);
        }
        this.failed.add(gameId);
        if (desc.styles) {
          this.resources.remove(styleUrl);
        }
        this.resources.remove(scriptUrl);
        this.loaded.delete(gameId);
        return null;
      }
    }

    async unload(gameId) {
      const instance = this.loaded.get(gameId);
      const desc = this.descriptors.get(gameId);
      if (!instance || !desc) {
        return;
      }
      try {
        if (typeof instance.deinit === 'function') {
          await instance.deinit();
        }
      } catch (error) {
        if (this.logger) {
          this.logger.error('Ошибка deinit игры «' + gameId + '»', error);
        }
      }
      this.loaded.delete(gameId);
      if (global.VNIM && global.VNIM.gameFactories) {
        delete global.VNIM.gameFactories[gameId];
      }
      if (desc.styles) {
        this.resources.remove(this._styleUrl(desc));
      }
      this.resources.remove(this._scriptUrl(desc));
      if (this.logger) {
        this.logger.info('Игра выгружена: ' + gameId);
      }
    }

    async unloadAll() {
      for (const gameId of Array.from(this.loaded.keys())) {
        await this.unload(gameId);
      }
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.GameRegistry = GameRegistry;
  global.VNIM.BrowserResources = BrowserResources;
  global.VNIM.gameFactories = global.VNIM.gameFactories || {};
  global.VNIM.registerGame = function (gameId, factory) {
    global.VNIM.gameFactories[gameId] = factory;
  };
  global.VNIM.gameDescriptors = global.VNIM.gameDescriptors || {};
  global.VNIM.registrations = global.VNIM.registrations || [];
  global.VNIM.joinGame = function (gameId, descriptor) {
    const desc = descriptor || (global.VNIM.gameDescriptors && global.VNIM.gameDescriptors[gameId]);
    global.VNIM.registrations.push({ gameId: gameId, descriptor: desc });
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      GameRegistry: GameRegistry,
      validateDescriptor: validateDescriptor,
      normalizeDescriptor: normalizeDescriptor
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
