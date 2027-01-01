(function (global) {
  'use strict';

  class EventBus {
    constructor(logger) {
      this.logger = logger || null;
      this.handlers = new Map();
    }

    on(event, handler) {
      if (typeof handler !== 'function') {
        return function () {};
      }
      if (!this.handlers.has(event)) {
        this.handlers.set(event, []);
      }
      this.handlers.get(event).push(handler);
      const self = this;
      return function () {
        self.off(event, handler);
      };
    }

    off(event, handler) {
      const list = this.handlers.get(event);
      if (!list) {
        return;
      }
      const index = list.indexOf(handler);
      if (index !== -1) {
        list.splice(index, 1);
      }
      if (list.length === 0) {
        this.handlers.delete(event);
      }
    }

    emit(event, payload) {
      const list = this.handlers.get(event);
      if (!list) {
        return;
      }
      const copy = list.slice();
      for (const handler of copy) {
        try {
          handler(payload);
        } catch (error) {
          if (this.logger) {
            this.logger.error('Ошибка обработчика события «' + event + '»', error);
          }
        }
      }
    }

    clear() {
      this.handlers.clear();
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.EventBus = EventBus;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { EventBus: EventBus };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
