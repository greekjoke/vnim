(function (global) {
  'use strict';

  class Logger {
    constructor(prefix, sink) {
      this.prefix = prefix || '[VNIM]';
      this.sink = sink || (typeof console !== 'undefined' ? console : null);
    }

    _write(level, args) {
      if (!this.sink) {
        return;
      }
      const fn = this.sink[level] || this.sink.log;
      if (typeof fn === 'function') {
        fn.apply(this.sink, [this.prefix].concat(args));
      }
    }

    info() {
      this._write('info', Array.prototype.slice.call(arguments));
    }

    warn() {
      this._write('warn', Array.prototype.slice.call(arguments));
    }

    error() {
      this._write('error', Array.prototype.slice.call(arguments));
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.Logger = Logger;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { Logger: Logger };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
