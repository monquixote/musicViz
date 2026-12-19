import { windowEnvelope } from '../math/easing.js';

const THEME_EQ_GRADIENTS = {
  neon: ['#00f5ff', '#a855f7', '#ff2a85'],
  arrakis: ['#c85a1a', '#f4b35c', '#00f0ff'],
  cavern: ['#0369a1', '#38bdf8', '#a5f3fc'],
};

export function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

export function formatTimePrecise(sec) {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${m}:${rem}`;
}

function ensureElement(id, tag, html, parent = document.body) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement(tag);
    el.id = id;
    if (html) el.innerHTML = html;
    parent.appendChild(el);
  }
  return el;
}

export function ensureHudElements({ showIntroTitle = false, isRenderMode = false } = {}) {
  if (!isRenderMode) {
    ensureElement(
      'preview-controls',
      'div',
      `
        <div class="controls-row">
          <button id="btn-play" type="button" aria-label="Play or pause">PLAY</button>
          <input id="scrubber" type="range" min="0" max="100" step="0.01" value="0" aria-label="Playback position" />
          <span id="preview-status">0:00.0</span>
        </div>
        <div class="sections-row" id="section-buttons"></div>
      `
    );
  }

  if (showIntroTitle) {
    ensureElement(
      'intro-title',
      'div',
      `
        <div class="intro-artist"></div>
        <div class="intro-main"></div>
        <div class="intro-sub"></div>
      `
    );
  }

  ensureElement(
    'hud-card',
    'div',
    `
      <div class="hud-left">
        <div class="hud-topline">
          <span class="hud-dot"></span>
          <span id="hud-artist"></span>
          <span class="hud-sep">//</span>
          <span id="hud-bar-beat">BAR 001 • INTRO</span>
        </div>
        <div id="hud-title"></div>
        <div class="hud-progress-row">
          <span id="hud-telemetry"></span>
          <div class="hud-progress-track">
            <div id="hud-progress-fill"></div>
          </div>
          <span id="hud-time">0:00 / 0:00</span>
        </div>
      </div>
      <div class="hud-right">
        <canvas id="hud-eq-canvas" width="212" height="52" aria-label="Audio spectrum equalizer"></canvas>
      </div>
    `
  );

  ensureElement('fade-overlay', 'div', '');
  ensureElement('loading-overlay', 'div', 'LOADING VISUALIZER...');
}

export function createHud(config, options = {}) {
  const hudCfg = {
    theme: 'neon',
    showIntroTitle: false,
    introWindow: null,
    outroWindow: null,
    eqColors: null,
    barPad: 3,
    ...config.hud,
    ...options,
  };

  if (typeof document !== 'undefined') {
    document.documentElement.dataset.mvTheme = hudCfg.theme;
  }

  const eqStops = hudCfg.eqColors || THEME_EQ_GRADIENTS[hudCfg.theme] || THEME_EQ_GRADIENTS.neon;

  const artistEl = document.getElementById('hud-artist');
  const titleEl = document.getElementById('hud-title');
  const timeEl = document.getElementById('hud-time');
  const telemetryEl = document.getElementById('hud-telemetry');
  const barBeatEl = document.getElementById('hud-bar-beat');
  const progressEl = document.getElementById('hud-progress-fill');
  const introEl = document.getElementById('intro-title');
  const eqCanvas = document.getElementById('hud-eq-canvas');
  const ctx = eqCanvas ? eqCanvas.getContext('2d') : null;

  const artistText = (config.artist || '').toUpperCase();
  const titleText = (config.title || 'UNTITLED').toUpperCase();
  const subtitleText = (config.subtitle || '').toUpperCase();

  if (artistEl) artistEl.textContent = artistText;
  if (titleEl) titleEl.textContent = titleText;

  if (introEl) {
    const ia = introEl.querySelector('.intro-artist');
    const im = introEl.querySelector('.intro-main');
    const isub = introEl.querySelector('.intro-sub');
    if (ia) ia.textContent = artistText;
    if (im) im.textContent = titleText;
    if (isub) isub.textContent = subtitleText;
  }

  let duration = config.duration || 0;
  let totalStr = formatTime(duration);
  let barDigits = hudCfg.barPad;

  function setDuration(nextDuration) {
    duration = Math.max(0, nextDuration || 0);
    totalStr = formatTime(duration);
  }

  function update(t, frameData, timeInfo, telemetry = null) {
    const pct = duration > 0 ? Math.max(0, Math.min(100, (t / duration) * 100)) : 0;
    if (progressEl) progressEl.style.width = `${pct.toFixed(2)}%`;
    if (timeEl) timeEl.textContent = `${formatTime(t)} / ${totalStr}`;
    if (barBeatEl && timeInfo) {
      const barStr = String(timeInfo.bar).padStart(barDigits, '0');
      barBeatEl.textContent = `BAR ${barStr} • ${String(timeInfo.section).toUpperCase()}`;
    }

    if (telemetryEl) {
      if (telemetry && telemetry.text) {
        telemetryEl.textContent = telemetry.text;
        telemetryEl.classList.toggle('is-active', Boolean(telemetry.active));
      } else {
        telemetryEl.textContent = '';
        telemetryEl.classList.remove('is-active');
      }
    }

    if (introEl) {
      if (document.body.classList.contains('thumb-title')) {
        introEl.style.opacity = '1';
      } else {
        let alpha = 0;
        if (hudCfg.introWindow) {
          const [start, end, fadeIn = 1.5, fadeOut = 2.0] = hudCfg.introWindow;
          alpha = Math.max(alpha, windowEnvelope(t, start, end, fadeIn, fadeOut));
        }
        if (hudCfg.outroWindow) {
          const [start, end, fadeIn = 0.8, fadeOut = 0.9] = hudCfg.outroWindow;
          alpha = Math.max(alpha, windowEnvelope(t, start, end, fadeIn, fadeOut));
        }
        introEl.style.opacity = alpha.toFixed(3);
      }
    }

    if (ctx && eqCanvas && frameData && frameData.bands) {
      const w = eqCanvas.width;
      const h = eqCanvas.height;
      ctx.clearRect(0, 0, w, h);

      const bands = frameData.bands;
      const peaks = frameData.peakBands || bands;
      const count = bands.length;
      const gap = 3;
      const barW = (w - gap * (count - 1)) / count;

      const grad = ctx.createLinearGradient(0, h, 0, 0);
      if (eqStops.length === 1) {
        grad.addColorStop(0, eqStops[0]);
        grad.addColorStop(1, eqStops[0]);
      } else {
        eqStops.forEach((c, idx) => {
          grad.addColorStop(idx / (eqStops.length - 1), c);
        });
      }

      for (let i = 0; i < count; i++) {
        const v = Math.max(0.04, Math.min(1, bands[i] ?? 0));
        const p = Math.max(v, Math.min(1, peaks[i] ?? v));

        const barH = v * (h - 5);
        const x = i * (barW + gap);
        const y = h - barH;

        ctx.fillStyle = grad;
        ctx.fillRect(x, y, barW, barH);

        const peakY = Math.max(1, h - p * (h - 5) - 2);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x, peakY, barW, 2);
      }
    }
  }

  return { update, setDuration };
}
