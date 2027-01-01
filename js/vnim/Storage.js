(function (global) {
  'use strict';

  class MemoryBackend {
    constructor() {
      this.map = new Map();
    }

    getItem(key) {
      return this.map.has(key) ? this.map.get(key) : null;
    }

    setItem(key, value) {
      this.map.set(key, String(value));
    }

    removeItem(key) {
      this.map.delete(key);
    }
  }

  class Storage {
    constructor(options) {
      const opts = options || {};
      this.logger = opts.logger || null;
      this.prefix = opts.prefix || 'vnim:v1:';
      this.backend = null;
      this.isPersistent = false;

      if (opts.backend) {
        this.backend = opts.backend;
        this.isPersistent = opts.persistent !== false;
      } else {
        this.backend = this._detectLocalStorage();
        this.isPersistent = this.backend !== null;
        if (!this.backend) {
          this.backend = new MemoryBackend();
          if (this.logger) {
            this.logger.warn('localStorage недоступен — данные хранятся в памяти до закрытия страницы');
          }
        }
      }
    }

    _detectLocalStorage() {
      try {
        if (typeof localStorage === 'undefined' || !localStorage) {
          return null;
        }
        const probe = '__vnim_storage_probe__';
        localStorage.setItem(probe, '1');
        localStorage.removeItem(probe);
        return localStorage;
      } catch (error) {
        if (this.logger) {
          this.logger.warn('localStorage недоступен', error);
        }
        return null;
      }
    }

    key(name) {
      return this.prefix + name;
    }

    getItem(name) {
      let raw = null;
      try {
        raw = this.backend.getItem(this.key(name));
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Не удалось прочитать данные из хранилища', name, error);
        }
        return null;
      }
      if (raw === null || raw === undefined) {
        return null;
      }
      try {
        return JSON.parse(raw);
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Повреждённые данные в хранилище — запись сброшена', name, error);
        }
        this.removeItem(name);
        return null;
      }
    }

    setItem(name, value) {
      try {
        this.backend.setItem(this.key(name), JSON.stringify(value));
        return true;
      } catch (error) {
        if (this.logger) {
          this.logger.error('Не удалось сохранить данные в хранилище', name, error);
        }
        return false;
      }
    }

    removeItem(name) {
      try {
        this.backend.removeItem(this.key(name));
      } catch (error) {
        if (this.logger) {
          this.logger.warn('Не удалось удалить данные из хранилища', name, error);
        }
      }
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.Storage = Storage;
  global.VNIM.MemoryBackend = MemoryBackend;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Storage: Storage, MemoryBackend: MemoryBackend };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
