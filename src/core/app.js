import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

import { AudioAnalysisSampler } from './audioSampler.js';
import { BeatClock } from '../choreography/beatClock.js';
import { createHud, ensureHudElements, formatTimePrecise } from '../hud/hud.js';
import { CINEMATIC_GRADE_SHADER, precompileScene } from '../three/helpers.js';

function resolveBaseUrl() {
  try {
    const meta = import.meta;
    if (meta && meta.env && typeof meta.env.BASE_URL === 'string') {
      return meta.env.BASE_URL;
    }
  } catch {
    // ignore outside Vite
  }
  return './';
}

function isEditableTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * Bootstraps a complete deterministic Three.js music video app with:
 * - ACES Filmic WebGLRenderer + PCFSoftShadowMap + EffectComposer + half-res UnrealBloomPass
 * - Pre-analyzed audio sampler (TRI_5 / TRI_3 smoothed + peak-hold)
 * - BeatClock section/bar/beat tracking
 * - Live browser preview controls (Play/Pause, scrubber, section jumps, keyboard shortcuts)
 * - Headless deterministic render API (`?render=1`, `?hideHud=1`, `?thumbTitle=1`)
 */
export async function createMusicVideoApp({ config, setup, canvasId = 'scene-canvas' }) {
  const params = new URLSearchParams(window.location.search);
  const isRenderMode = params.get('render') === '1';
  const hideHud = params.get('hideHud') === '1';
  const thumbTitle = params.get('thumbTitle') === '1';

  if (isRenderMode) document.body.classList.add('render-mode');
  if (hideHud) document.body.classList.add('hide-hud');
  if (thumbTitle) document.body.classList.add('thumb-title');

  const renderWidth = config.render?.width ?? 1920;
  const renderHeight = config.render?.height ?? 1080;
  const renderFps = config.render?.fps ?? 60;
  const baseUrl = resolveBaseUrl();
  const audioUrl = config.audioUrl ?? `${baseUrl}audio/preview.mp3`;
  const analysisUrl = config.analysisUrl ?? `${baseUrl}audio/analysis.json`;

  const hudCfg = {
    theme: 'neon',
    showIntroTitle: false,
    ...config.hud,
  };
  ensureHudElements({ showIntroTitle: hudCfg.showIntroTitle, isRenderMode });

  const loadingOverlay = document.getElementById('loading-overlay');
  const fadeOverlay = document.getElementById('fade-overlay');

  let canvas = document.getElementById(canvasId);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = canvasId;
    document.body.prepend(canvas);
  }

  const rendererCfg = {
    antialias: true,
    powerPreference: 'high-performance',
    shadows: true,
    exposure: 1.08,
    toneMapping: THREE.ACESFilmicToneMapping,
    maxPixelRatio: 1.25,
    precompile: true,
    ...config.renderer,
  };

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: rendererCfg.antialias,
    powerPreference: rendererCfg.powerPreference,
  });
  renderer.shadowMap.enabled = Boolean(rendererCfg.shadows);
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = rendererCfg.toneMapping;
  renderer.toneMappingExposure = rendererCfg.exposure;
  const maxAnisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  if (config.scene?.background !== undefined) {
    scene.background = new THREE.Color(config.scene.background);
  }

  const cameraCfg = {
    fov: 52,
    near: 0.1,
    far: 1000,
    ...config.camera,
  };
  const camera = new THREE.PerspectiveCamera(
    cameraCfg.fov,
    renderWidth / renderHeight,
    cameraCfg.near,
    cameraCfg.far
  );

  const bloomCfg = {
    enabled: true,
    strength: 0.42,
    radius: 0.52,
    threshold: 0.8,
    ...config.bloom,
  };

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = bloomCfg.enabled
    ? new UnrealBloomPass(
        new THREE.Vector2(Math.floor(renderWidth / 2), Math.floor(renderHeight / 2)),
        bloomCfg.strength,
        bloomCfg.radius,
        bloomCfg.threshold
      )
    : null;
  if (bloomPass) composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  let gradePass = null;
  if (config.grade && config.grade.enabled !== false) {
    gradePass = new ShaderPass(CINEMATIC_GRADE_SHADER);
    if (config.grade.vignette !== undefined) gradePass.uniforms.uVignette.value = config.grade.vignette;
    if (config.grade.aberration !== undefined) gradePass.uniforms.uAberration.value = config.grade.aberration;
    if (config.grade.grain !== undefined) gradePass.uniforms.uGrain.value = config.grade.grain;
    if (config.grade.contrast !== undefined) gradePass.uniforms.uContrast.value = config.grade.contrast;
    if (config.grade.saturation !== undefined) gradePass.uniforms.uSaturation.value = config.grade.saturation;
    if (config.grade.rain !== undefined) gradePass.uniforms.uRain.value = config.grade.rain;
    composer.addPass(gradePass);
  }

  let lastRenderedT = 0;
  let renderAtTimeRef = null;

  function updateRendererSize() {
    const w = isRenderMode ? renderWidth : window.innerWidth;
    const h = isRenderMode ? renderHeight : window.innerHeight;
    const pr = isRenderMode ? 1 : Math.min(window.devicePixelRatio || 1, rendererCfg.maxPixelRatio);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    if (bloomPass) {
      bloomPass.resolution.set(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2)));
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  updateRendererSize();

  const onResize = () => {
    updateRendererSize();
    if (renderAtTimeRef) renderAtTimeRef(lastRenderedT);
  };
  if (!isRenderMode) {
    window.addEventListener('resize', onResize);
  }

  try {
    const analysisRes = await fetch(analysisUrl);
    if (!analysisRes.ok) {
      throw new Error(`Failed to fetch ${analysisUrl} (HTTP ${analysisRes.status})`);
    }
    const analysisData = await analysisRes.json();
    const sampler = new AudioAnalysisSampler(analysisData, config.sampler);
    const duration = config.duration ?? analysisData.duration ?? sampler.duration;

    const beatClock = new BeatClock({
      bpm: config.bpm ?? analysisData.bpm ?? 120,
      beatsPerBar: config.beatsPerBar ?? 4,
      sections: config.sections ?? [],
    });

    const hud = createHud({ ...config, duration }, hudCfg);
    hud.setDuration(duration);

    const ctx = {
      scene,
      camera,
      renderer,
      composer,
      bloomPass,
      gradePass,
      maxAnisotropy,
      config: { ...config, duration, renderFps, renderWidth, renderHeight },
      beatClock,
      sampler,
      analysisData,
      isRenderMode,
      baseUrl,
    };

    const setupResult = (await setup(ctx)) || {};
    const updateFn = typeof setupResult === 'function' ? setupResult : setupResult.update;
    const telemetryFn = typeof setupResult === 'object' ? setupResult.telemetry : null;
    const onDispose = typeof setupResult === 'object' ? setupResult.onDispose : null;

    if (rendererCfg.precompile !== false) {
      precompileScene(renderer, scene, camera);
    }

    const fadeInSec = config.fade?.inSec ?? 1.0;
    const fadeOutSec = config.fade?.outSec ?? 1.5;

    let isPlaying = false;

    function renderAtTime(t) {
      const clampedT = Math.max(0, Math.min(duration, t));
      lastRenderedT = clampedT;
      const frameData = sampler.sampleAtTime(clampedT);
      const timeInfo = beatClock.getTimeInfo(clampedT);

      if (gradePass) {
        gradePass.uniforms.uTime.value = clampedT;
      }

      const updateResult = updateFn ? updateFn(clampedT, frameData, timeInfo) : undefined;
      const telemetry =
        updateResult && updateResult.telemetry !== undefined
          ? updateResult.telemetry
          : telemetryFn
            ? telemetryFn(clampedT, frameData, timeInfo)
            : null;

      hud.update(clampedT, frameData, timeInfo, telemetry);
      if (bloomPass || gradePass) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }

      if (fadeOverlay) {
        const applyFadeIn = isRenderMode || isPlaying || clampedT > 0.01;
        const fadeIn = applyFadeIn && fadeInSec > 0 ? Math.max(0, 1 - clampedT / fadeInSec) : 0;
        const fadeOut =
          fadeOutSec > 0 ? Math.max(0, (clampedT - (duration - fadeOutSec)) / fadeOutSec) : 0;
        fadeOverlay.style.opacity = String(Math.min(1, Math.max(fadeIn, fadeOut)));
      }
    }

    renderAtTimeRef = renderAtTime;
    renderAtTime(0);
    if (loadingOverlay) loadingOverlay.classList.add('hidden');

    if (isRenderMode) {
      window.__RENDER_API__ = {
        frameCount: analysisData.frameCount ?? Math.round(duration * renderFps),
        fps: renderFps,
        duration,
        renderFrame(frameIdx) {
          renderAtTime(frameIdx / renderFps);
        },
        renderAtSeconds(sec) {
          renderAtTime(sec);
        },
        renderAtBar(bar) {
          renderAtTime(beatClock.barToSec(bar));
        },
      };
      return {
        renderAtTime,
        dispose() {
          gradePass?.dispose?.();
          onDispose?.();
        },
      };
    }

    // Interactive live browser preview
    const audio = new Audio(audioUrl);
    audio.preload = 'auto';

    const btnPlay = document.getElementById('btn-play');
    const scrubber = document.getElementById('scrubber');
    const statusEl = document.getElementById('preview-status');
    const sectionButtonsEl = document.getElementById('section-buttons');

    if (scrubber) scrubber.max = String(duration);

    if (sectionButtonsEl && beatClock.sections.length > 0) {
      sectionButtonsEl.innerHTML = '';
      for (const sec of beatClock.sections) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'section-btn';
        btn.textContent = `${sec.name} (${sec.startBar})`;
        btn.addEventListener('click', () => {
          const targetT = Math.max(0, Math.min(duration, beatClock.barToSec(sec.startBar)));
          audio.currentTime = targetT;
          if (scrubber) scrubber.value = String(targetT);
          renderAtTime(targetT);
        });
        sectionButtonsEl.appendChild(btn);
      }
      const hint = document.createElement('span');
      hint.className = 'preview-hint';
      hint.textContent = 'Space Play · H HUD · F Fullscreen · ←/→ Bar';
      sectionButtonsEl.appendChild(hint);
    }

    async function togglePlay() {
      if (isPlaying) {
        audio.pause();
        isPlaying = false;
        if (btnPlay) btnPlay.textContent = 'PLAY';
      } else {
        await audio.play();
        isPlaying = true;
        if (btnPlay) btnPlay.textContent = 'PAUSE';
      }
    }

    if (btnPlay) btnPlay.addEventListener('click', togglePlay);
    audio.addEventListener('ended', () => {
      isPlaying = false;
      if (btnPlay) btnPlay.textContent = 'PLAY';
    });

    if (scrubber) {
      scrubber.addEventListener('input', () => {
        const val = Number.parseFloat(scrubber.value);
        audio.currentTime = val;
        renderAtTime(val);
      });
    }

    const onKeyDown = (e) => {
      if (isEditableTarget(e.target)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'h' || e.key === 'H') {
        document.body.classList.toggle('hide-hud');
      } else if (e.key === 'f' || e.key === 'F') {
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const targetT = Math.max(0, Math.min(duration, (audio.currentTime || 0) + dir * beatClock.barSec));
        audio.currentTime = targetT;
        if (scrubber) scrubber.value = String(targetT);
        renderAtTime(targetT);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    let rafId = 0;
    let disposed = false;
    function tick() {
      if (disposed) return;
      const t = audio.currentTime || 0;
      if (isPlaying) {
        if (scrubber) scrubber.value = String(t);
        renderAtTime(t);
      }
      if (statusEl) statusEl.textContent = formatTimePrecise(t);
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);

    return {
      renderAtTime,
      beatClock,
      sampler,
      dispose() {
        disposed = true;
        cancelAnimationFrame(rafId);
        audio.pause();
        window.removeEventListener('resize', onResize);
        window.removeEventListener('keydown', onKeyDown);
        gradePass?.dispose?.();
        onDispose?.();
      },
    };
  } catch (err) {
    console.error(err);
    if (loadingOverlay) {
      loadingOverlay.classList.remove('hidden');
      loadingOverlay.textContent = `ERROR: ${err.message}`;
    }
    throw err;
  }
}
