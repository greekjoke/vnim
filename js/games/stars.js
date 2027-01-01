(function (global) {
  'use strict';

  const SPEED_PRESETS = {
    'Медленно': [1200, 5000],
    'Нормально': [600, 2000],
    'Быстро': [200, 1500]
  };

  const CONTRAST_PRESETS = {
    'Слабый': 0.2,
    'Нормально': 0.5,
    'Сильный': 0.8
  };

  const DURATION_PRESETS = {
    '30 секунд': 30,
    '1 минута': 60,
    '2 минуты': 120,
    '5 минут': 300
  };

  const DEFAULTS = {
    speed: 'Нормально',
    contrast: 'Нормально',
    background: '#5f7669',
    duration: '2 минуты'
  };

  function parseSettings(options) {
    const map = Object.assign({}, DEFAULTS);
    if (Array.isArray(options)) {
      for (const item of options) {
        if (item && typeof item.code === 'string') {
          map[item.code] = item.value;
        }
      }
    }
    const speedRange = SPEED_PRESETS[map.speed] || SPEED_PRESETS[DEFAULTS.speed];
    return {
      speed: SPEED_PRESETS[map.speed] ? map.speed : DEFAULTS.speed,
      contrastValue: CONTRAST_PRESETS[map.contrast] !== undefined ? CONTRAST_PRESETS[map.contrast] : CONTRAST_PRESETS[DEFAULTS.contrast],
      background: typeof map.background === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(map.background) ? map.background : DEFAULTS.background,
      durationSeconds: DURATION_PRESETS[map.duration] || DURATION_PRESETS[DEFAULTS.duration],
      minIntervalMs: speedRange[0],
      maxIntervalMs: speedRange[1]
    };
  }

  function qualityFromCounts(shown, clicks) {
    if (!shown || !clicks || shown <= 0 || clicks <= 0) {
      return 0;
    }
    const value = (1 - Math.abs((clicks - shown) / (clicks + shown))) * 100;
    if (!Number.isFinite(value)) {
      return 0;
    }
    return Math.min(100, Math.max(0, value));
  }

  // Плавная кривая ease-in-out: cubic smoothstep u^2 * (3 - 2u), u ограничивается [0, 1].
  function easeInOut(u) {
    const t = Math.min(1, Math.max(0, Number(u) || 0));
    return t * t * (3 - 2 * t);
  }

  // Прозрачность звезды в момент активного времени elapsedMs:
  // 0 -> peak за первые T/2 жизни, peak -> 0 за вторые T/2 (T = hideAt - bornAt).
  function starAlpha(star, elapsedMs, peak) {
    const peakValue = Math.min(1, Math.max(0, Number(peak) || 0));
    if (!star || !(peakValue > 0)) {
      return 0;
    }
    const bornAt = Number(star.bornAt);
    const hideAt = Number(star.hideAt);
    const duration = hideAt - bornAt;
    if (!(duration > 0)) {
      return 0;
    }
    const elapsed = Number(elapsedMs) || 0;
    const t = Math.min(1, Math.max(0, (elapsed - bornAt) / duration));
    const progress = t < 0.5 ? easeInOut(t * 2) : easeInOut((1 - t) * 2);
    return peakValue * progress;
  }

  class StarsEngine {
    constructor(options) {
      const opts = options || {};
      this.random = opts.random || Math.random;
      this.width = opts.width || 800;
      this.height = opts.height || 600;
      this.padding = opts.padding === undefined ? 10 : opts.padding;
      this.maxDeltaMs = opts.maxDeltaMs || 1000;
      this.settings = parseSettings(opts.settings);
      this.reset();
    }

    reset() {
      this.elapsedMs = 0;
      this.running = false;
      this.finished = false;
      this.stars = [];
      this.nextId = 0;
      this.shownFigures = 0;
      this.clicks = 0;
      this.nextSpawnAt = 0;
    }

    start(options) {
      if (options) {
        this.settings = parseSettings(options);
      }
      this.reset();
      this.running = true;
      this.nextSpawnAt = this._randomInterval();
      return this;
    }

    stop() {
      this.running = false;
      this.stars = [];
    }

    pause() {
      this.running = false;
    }

    resume() {
      if (!this.finished) {
        this.running = true;
      }
    }

    _randomInterval() {
      const min = this.settings.minIntervalMs;
      const max = this.settings.maxIntervalMs;
      return min + this.random() * (max - min);
    }

    _randomVisibility() {
      return this._randomInterval();
    }

    resize(width, height) {
      const newWidth = Math.max(1, Number(width) || 1);
      const newHeight = Math.max(1, Number(height) || 1);
      const oldWidth = Math.max(1, this.width);
      const oldHeight = Math.max(1, this.height);
      const ratioX = newWidth / oldWidth;
      const ratioY = newHeight / oldHeight;
      this.width = newWidth;
      this.height = newHeight;
      for (const star of this.stars) {
        star.x *= ratioX;
        star.y *= ratioY;
        star.size = Math.min(newWidth * 0.05, Math.max(newWidth * 0.01, star.size * ratioX));
        this._clampStar(star);
      }
    }

    _clampStar(star) {
      const pad = this.padding;
      const maxX = Math.max(pad, this.width - pad - star.size);
      const maxY = Math.max(pad, this.height - pad - star.size);
      star.x = Math.min(maxX, Math.max(pad, star.x));
      star.y = Math.min(maxY, Math.max(pad, star.y));
    }

    _spawnStar() {
      const width = this.width;
      const height = this.height;
      const size = width * (0.01 + this.random() * 0.04);
      const maxX = Math.max(this.padding, width - this.padding - size);
      const maxY = Math.max(this.padding, height - this.padding - size);
      const x = this.padding + this.random() * Math.max(0, maxX - this.padding);
      const y = this.padding + this.random() * Math.max(0, maxY - this.padding);
      const star = {
        id: this.nextId += 1,
        x: x,
        y: y,
        size: size,
        rotation: this.random() * Math.PI * 2,
        bornAt: this.elapsedMs,
        hideAt: this.elapsedMs + this._randomVisibility(),
        marked: false
      };
      this.stars.push(star);
      this.shownFigures += 1;
      return star;
    }

    update(deltaMs) {
      if (!this.running || this.finished) {
        return { finishedNow: false };
      }
      const delta = Math.min(this.maxDeltaMs, Math.max(0, Number(deltaMs) || 0));
      this.elapsedMs += delta;

      let guard = 0;
      while (this.elapsedMs >= this.nextSpawnAt && !this.finished && guard < 100) {
        guard += 1;
        this._spawnStar();
        this.nextSpawnAt = this.elapsedMs + this._randomInterval();
      }

      this.stars = this.stars.filter(function (star) {
        return star.hideAt > this.elapsedMs;
      }, this);

      if (this.elapsedMs >= this.settings.durationSeconds * 1000) {
        this.finished = true;
        this.running = false;
        this.stars = [];
        return { finishedNow: true };
      }
      return { finishedNow: false };
    }

    registerClick() {
      if (!this.running || this.finished) {
        return { counted: false, reason: 'inactive' };
      }
      const visible = this.stars;
      if (visible.length === 0) {
        this.clicks += 1;
        return { counted: true, reason: 'between', clicks: this.clicks, score: this.clicks };
      }
      let target = null;
      for (const star of visible) {
        if (!star.marked) {
          target = star;
          break;
        }
      }
      if (!target) {
        return { counted: false, reason: 'all-marked' };
      }
      target.marked = true;
      this.clicks += 1;
      return { counted: true, reason: 'figure', clicks: this.clicks, score: this.clicks, starId: target.id };
    }

    remainingSeconds() {
      const total = this.settings.durationSeconds;
      const remainingMs = Math.max(0, total * 1000 - this.elapsedMs);
      return Math.ceil(remainingMs / 1000);
    }

    getScore() {
      return this.clicks;
    }

    quality() {
      return qualityFromCounts(this.shownFigures, this.clicks);
    }

    details() {
      return {
        shownFigures: this.shownFigures,
        clicks: this.clicks,
        matchPercent: this.quality(),
        quality: this.quality()
      };
    }
  }

  class StarsGame {
    constructor(host) {
      this.host = host || null;
      this.engine = new StarsEngine({ random: Math.random });
      this.document = typeof document !== 'undefined' ? document : null;
      this.canvas = null;
      this.ctx = null;
      this.stage = null;
      this.extra = null;
      this.image = null;
      this.imageReady = false;
      this.started = false;
      this._resizeObserver = null;
      this._lastHudKey = '';
      this._clickHandler = null;
      this._resizeHandler = null;
    }

    init() {
      if (!this.document) {
        return;
      }
      this.stage = this.document.getElementById('game-stage');
      this.extra = this.document.getElementById('game-extra');
      this.canvas = this.document.createElement('canvas');
      this.canvas.className = 'game-canvas';
      this.canvas.id = 'stars-canvas';
      this.stage.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');

      const desc = global.VNIM && global.VNIM.gameDescriptors && global.VNIM.gameDescriptors.stars;
      const mediaPath = (desc && desc.custom && desc.custom.media) || 'media/stars/star.svg';
      this.image = new Image();
      this.image.onload = function () {
        this.imageReady = true;
      }.bind(this);
      this.image.onerror = function () {
        this.imageReady = false;
        if (global.VNIM && global.VNIM.app) {
          global.VNIM.app.logger.warn('Не удалось загрузить изображение звезды — используется векторная отрисовка');
        }
      }.bind(this);
      this.image.src = mediaPath;

      const panel = this.document.createElement('div');
      panel.className = 'stars-extra';
      const info = this.document.createElement('div');
      info.className = 'stars-info';
      const clicks = this.document.createElement('span');
      clicks.className = 'stars-clicks';
      clicks.textContent = 'Клики: 0';
      const remaining = this.document.createElement('span');
      remaining.className = 'stars-remaining';
      remaining.textContent = 'Осталось: 00:00';
      info.appendChild(clicks);
      info.appendChild(remaining);
      const button = this.document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-primary stars-click-btn';
      button.textContent = 'Клик';
      this._clickHandler = function (event) {
        event.preventDefault();
        this._registerClick();
      }.bind(this);
      button.addEventListener('click', this._clickHandler);
      panel.appendChild(info);
      panel.appendChild(button);
      this.extra.appendChild(panel);
      this._panel = panel;
      this._clicksLabel = clicks;
      this._remainingLabel = remaining;
      this._clickButton = button;

      if (typeof ResizeObserver !== 'undefined' && this.stage) {
        this._resizeObserver = new ResizeObserver(function () {
          this._resizeToStage();
        }.bind(this));
        this._resizeObserver.observe(this.stage);
      }
    }

    deinit() {
      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
        this._resizeObserver = null;
      }
      if (this._clickButton && this._clickHandler) {
        this._clickButton.removeEventListener('click', this._clickHandler);
      }
      if (this.canvas && this.canvas.parentNode) {
        this.canvas.parentNode.removeChild(this.canvas);
      }
      if (this._panel && this._panel.parentNode) {
        this._panel.parentNode.removeChild(this._panel);
      }
      this.canvas = null;
      this.ctx = null;
      this._panel = null;
      this._clickButton = null;
      this._clicksLabel = null;
      this._remainingLabel = null;
      this.started = false;
      this.engine.stop();
    }

    _stageSize() {
      if (!this.stage) {
        return { width: 800, height: 600 };
      }
      const width = this.stage.clientWidth || 800;
      const height = this.stage.clientHeight || 600;
      return { width: width, height: height };
    }

    _resizeToStage() {
      if (!this.canvas) {
        return;
      }
      const size = this._stageSize();
      const dpr = Math.max(1, Math.min(3, global.devicePixelRatio || 1));
      this.canvas.width = Math.round(size.width * dpr);
      this.canvas.height = Math.round(size.height * dpr);
      this.canvas.style.width = size.width + 'px';
      this.canvas.style.height = size.height + 'px';
      if (this.ctx) {
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      this.engine.resize(size.width, size.height);
    }

    start(options) {
      this.started = true;
      this.engine.start(options);
      this._lastHudKey = '';
      this._resizeToStage();
      this._updateHud(true);
      this._draw();
    }

    pause() {
      this.engine.pause();
    }

    resume() {
      this.engine.resume();
    }

    stop() {
      this.started = false;
      this.engine.stop();
      if (this.ctx) {
        this._clear();
      }
    }

    _clear() {
      if (!this.ctx || !this.canvas) {
        return;
      }
      const size = this._stageSize();
      this.ctx.clearRect(0, 0, size.width, size.height);
      this.ctx.fillStyle = this.engine.settings.background;
      this.ctx.fillRect(0, 0, size.width, size.height);
    }

    _drawStar(star) {
      const alpha = starAlpha(star, this.engine.elapsedMs, this.engine.settings.contrastValue);
      if (alpha <= 0) {
        return;
      }
      const ctx = this.ctx;
      const cx = star.x + star.size / 2;
      const cy = star.y + star.size / 2;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(cx, cy);
      ctx.rotate(star.rotation);
      if (this.imageReady && this.image) {
        ctx.drawImage(this.image, -star.size / 2, -star.size / 2, star.size, star.size);
      } else {
        ctx.fillStyle = '#ffd35a';
        ctx.beginPath();
        const outer = star.size / 2;
        const inner = outer * 0.45;
        for (let i = 0; i < 10; i += 1) {
          const radius = i % 2 === 0 ? outer : inner;
          const angle = (Math.PI / 5) * i - Math.PI / 2;
          const px = Math.cos(angle) * radius;
          const py = Math.sin(angle) * radius;
          if (i === 0) {
            ctx.moveTo(px, py);
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    _draw() {
      if (!this.ctx) {
        return;
      }
      this._clear();
      for (const star of this.engine.stars) {
        this._drawStar(star);
      }
    }

    render(deltaTime) {
      if (!this.started) {
        return;
      }
      const result = this.engine.update(deltaTime);
      this._draw();
      this._updateHud(false);
      if (result.finishedNow) {
        this._finish();
      }
    }

    _finish() {
      if (this.host) {
        this.host.setDetails(this.engine.details());
        this.host.finish();
      }
    }

    _updateHud(force) {
      if (!this._clicksLabel || !this._remainingLabel) {
        return;
      }
      const clicks = this.engine.clicks;
      const remaining = this.engine.remainingSeconds();
      const key = clicks + ':' + remaining;
      if (!force && key === this._lastHudKey) {
        return;
      }
      this._lastHudKey = key;
      this._clicksLabel.textContent = 'Клики: ' + clicks;
      const minutes = Math.floor(remaining / 60);
      const seconds = remaining % 60;
      const clock = (minutes < 10 ? '0' + minutes : String(minutes)) + ':' + (seconds < 10 ? '0' + seconds : String(seconds));
      this._remainingLabel.textContent = 'Осталось: ' + clock;
    }

    _registerClick() {
      if (!this.engine.running || this.engine.finished) {
        return;
      }
      const result = this.engine.registerClick();
      if (result.counted) {
        if (this.host) {
          this.host.setScore(result.score);
        }
        this._updateHud(true);
      }
    }

    playerClick() {
      this._registerClick();
    }

    playerKeyUp(keyCode) {
      if (keyCode === 'Space' || keyCode === ' ' || keyCode === 'Spacebar') {
        this._registerClick();
      }
    }

    viewSizeUpdate() {
      if (!this.started) {
        return;
      }
      this._resizeToStage();
      this._draw();
    }

    calcQuality() {
      return this.engine.quality();
    }
  }

  global.VNIM = global.VNIM || {};
  global.VNIM.StarsEngine = StarsEngine;
  global.VNIM.StarsGame = StarsGame;
  global.VNIM.STARS_PRESETS = {
    SPEED_PRESETS: SPEED_PRESETS,
    CONTRAST_PRESETS: CONTRAST_PRESETS,
    DURATION_PRESETS: DURATION_PRESETS
  };
  if (typeof global.VNIM.registerGame === 'function') {
    global.VNIM.registerGame('stars', function (host) {
      return new StarsGame(host);
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      StarsEngine: StarsEngine,
      StarsGame: StarsGame,
      parseSettings: parseSettings,
      qualityFromCounts: qualityFromCounts,
      easeInOut: easeInOut,
      starAlpha: starAlpha,
      SPEED_PRESETS: SPEED_PRESETS,
      CONTRAST_PRESETS: CONTRAST_PRESETS,
      DURATION_PRESETS: DURATION_PRESETS
    };
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
