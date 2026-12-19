import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ENVELOPE_PRESETS = {
  standard: {
    lowAttack: 0.25, lowRelease: 0.84,
    midAttack: 0.25, midRelease: 0.84,
    highAttack: 0.20, highRelease: 0.82,
    rmsAttack: 0.30, rmsRelease: 0.86,
    bandAttack: 0.20, bandRelease: 0.82,
    kickThresh: 0.08, kickGain: 4.5, kickDecay: 0.80,
    snareThresh: 0.07, snareGain: 4.5, snareDecay: 0.78,
  },
  fast: {
    lowAttack: 0.20, lowRelease: 0.78,
    midAttack: 0.20, midRelease: 0.80,
    highAttack: 0.15, highRelease: 0.76,
    rmsAttack: 0.25, rmsRelease: 0.82,
    bandAttack: 0.18, bandRelease: 0.78,
    kickThresh: 0.075, kickGain: 4.8, kickDecay: 0.72,
    snareThresh: 0.065, snareGain: 4.8, snareDecay: 0.70,
  },
  ambient: {
    lowAttack: 0.40, lowRelease: 0.90,
    midAttack: 0.40, midRelease: 0.90,
    highAttack: 0.35, highRelease: 0.88,
    rmsAttack: 0.42, rmsRelease: 0.92,
    bandAttack: 0.35, bandRelease: 0.89,
    kickThresh: 0.10, kickGain: 3.8, kickDecay: 0.86,
    snareThresh: 0.09, snareGain: 3.8, snareDecay: 0.84,
  },
};

function printHelp() {
  console.log(`Usage: music-viz analyze [options]

Reads music-viz.config.js from the current directory, creates public/audio/preview.mp3
and public/audio/analysis.json (16 log FFT bands, RMS, low/mid/high, kick/snare flux).

Options:
  --config <path>       Config file path (default: music-viz.config.js)
  --wav <path>          Override source WAV path
  --bpm <number>        Override BPM
  --beats-per-bar <n>   Override beats per bar
  --preset <name>       Envelope preset: standard | fast | ambient
  --fps <number>        Analysis frame rate (default: config.render.fps or 60)
  --bitrate <rate>      Preview MP3 bitrate (default: 128k)
  --out-dir <dir>       Output directory (default: public/audio)
  -h, --help            Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    config: 'music-viz.config.js',
    wav: null,
    bpm: null,
    beatsPerBar: null,
    preset: null,
    fps: null,
    bitrate: null,
    outDir: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--config') opts.config = argv[++i];
    else if (a === '--wav') opts.wav = argv[++i];
    else if (a === '--bpm') opts.bpm = Number.parseFloat(argv[++i]);
    else if (a === '--beats-per-bar') opts.beatsPerBar = Number.parseInt(argv[++i], 10);
    else if (a === '--preset') opts.preset = argv[++i];
    else if (a === '--fps') opts.fps = Number.parseFloat(argv[++i]);
    else if (a === '--bitrate') opts.bitrate = argv[++i];
    else if (a === '--out-dir') opts.outDir = argv[++i];
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

async function loadConfig(configPath) {
  const abs = path.resolve(configPath);
  if (!fs.existsSync(abs)) return {};
  const mod = await import(pathToFileURL(abs).href);
  return mod.default || mod.CONFIG || mod;
}

function resolveSourceWav(configuredWav, cliWav) {
  if (cliWav) {
    const abs = path.resolve(cliWav);
    if (!fs.existsSync(abs)) throw new Error(`Source WAV not found: ${abs}`);
    return abs;
  }
  if (configuredWav) {
    const abs = path.resolve(configuredWav);
    if (fs.existsSync(abs)) return abs;
  }
  const resourcesDir = path.resolve('resources');
  if (fs.existsSync(resourcesDir)) {
    const wavs = fs.readdirSync(resourcesDir).filter((f) => f.toLowerCase().endsWith('.wav'));
    if (wavs.length === 1) {
      const found = path.join(resourcesDir, wavs[0]);
      console.log(`Configured WAV missing; auto-detected ${path.relative(process.cwd(), found)}`);
      return found;
    }
    if (wavs.length > 1) {
      throw new Error(
        `Configured WAV not found and multiple WAV files exist in resources/: ${wavs.join(', ')}. Pass --wav <path>.`
      );
    }
  }
  throw new Error(
    `Source WAV not found (${configuredWav || 'resources/track.wav'}). Place a .wav file in resources/ or pass --wav <path>.`
  );
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Math.max(sorted[idx] || 1e-4, 1e-4);
}

export async function runAnalyze(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return;
  }

  const config = await loadConfig(opts.config);
  const sourceWav = resolveSourceWav(config.sourceWav, opts.wav);
  const outDir = path.resolve(opts.outDir || config.analyze?.outDir || 'public/audio');
  const previewMp3 = path.join(outDir, 'preview.mp3');
  const analysisJson = path.join(outDir, 'analysis.json');

  const fps = opts.fps ?? config.analyze?.fps ?? config.render?.fps ?? 60;
  const bpm = opts.bpm ?? config.bpm ?? 120;
  const beatsPerBar = opts.beatsPerBar ?? config.beatsPerBar ?? 4;
  const bitrate = opts.bitrate ?? config.analyze?.previewBitrate ?? '128k';
  const presetName = opts.preset ?? config.analyze?.preset ?? (bpm >= 150 ? 'fast' : 'standard');
  const basePreset = ENVELOPE_PRESETS[presetName];
  if (!basePreset) {
    throw new Error(`Unknown preset "${presetName}". Expected standard, fast, or ambient.`);
  }
  const env = { ...basePreset, ...config.analyze?.envelope };

  const sampleRate = 22050;
  const fftSize = 1024;
  const numBands = 16;

  fs.mkdirSync(outDir, { recursive: true });

  // 1. Probe exact duration
  const probeRaw = execFileSync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', sourceWav],
    { encoding: 'utf8' }
  );
  const probe = JSON.parse(probeRaw);
  const duration = Number.parseFloat(probe.format.duration);
  const frameCount = Math.round(duration * fps);

  console.log(
    `Analyzing ${path.basename(sourceWav)} (${duration.toFixed(3)}s, ${frameCount} frames @ ${fps}fps, ${bpm} BPM, preset=${presetName})`
  );

  // 2. Generate preview MP3
  console.log(`Generating ${path.relative(process.cwd(), previewMp3)} (${bitrate})...`);
  execFileSync('ffmpeg', [
    '-y',
    '-v', 'error',
    '-i', sourceWav,
    '-vn',
    '-ar', '44100',
    '-ac', '2',
    '-c:a', 'libmp3lame',
    '-b:a', bitrate,
    previewMp3,
  ]);

  // 3. Extract mono PCM
  console.log('Extracting PCM samples for FFT...');
  const pcmResult = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', sourceWav, '-ac', '1', '-ar', String(sampleRate), '-f', 's16le', '-'],
    { maxBuffer: 256 * 1024 * 1024 }
  );
  if (pcmResult.status !== 0) {
    throw new Error(`ffmpeg PCM extraction failed: ${pcmResult.stderr?.toString()}`);
  }

  const pcmBuf = pcmResult.stdout;
  const totalSamples = Math.floor(pcmBuf.length / 2);
  const samples = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    samples[i] = pcmBuf.readInt16LE(i * 2) / 32768.0;
  }

  // Hann window
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const binHz = sampleRate / fftSize;
  const halfBins = fftSize >> 1;
  const minFreq = 32;
  const maxFreq = 10000;
  const bandRanges = [];
  for (let b = 0; b < numBands; b++) {
    const f0 = minFreq * Math.pow(maxFreq / minFreq, b / numBands);
    const f1 = minFreq * Math.pow(maxFreq / minFreq, (b + 1) / numBands);
    const k0 = Math.max(1, Math.floor(f0 / binHz));
    const k1 = Math.min(halfBins - 1, Math.max(k0, Math.ceil(f1 / binHz)));
    bandRanges.push([k0, k1]);
  }

  function avgBandEnergy(mag, hzLow, hzHigh) {
    const k0 = Math.max(1, Math.floor(hzLow / binHz));
    const k1 = Math.min(halfBins - 1, Math.ceil(hzHigh / binHz));
    let sum = 0;
    let count = 0;
    for (let k = k0; k <= k1; k++) {
      sum += mag[k];
      count++;
    }
    return count > 0 ? sum / count : 0;
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const mag = new Float32Array(halfBins);
  const rawFrames = [];

  for (let f = 0; f < frameCount; f++) {
    const center = Math.floor((f / fps) * sampleRate);
    const start = center - (fftSize >> 1);
    let sqSum = 0;

    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const s = idx >= 0 && idx < totalSamples ? samples[idx] : 0;
      sqSum += s * s;
      re[i] = s * hann[i];
      im[i] = 0;
    }

    fft(re, im);

    for (let k = 0; k < halfBins; k++) {
      mag[k] = Math.hypot(re[k], im[k]) / (fftSize * 0.25);
    }

    const rms = Math.sqrt(sqSum / fftSize);
    const low = avgBandEnergy(mag, 20, 140);
    const mid = avgBandEnergy(mag, 180, 2200);
    const high = avgBandEnergy(mag, 2500, 10000);

    const bands = new Float32Array(numBands);
    for (let b = 0; b < numBands; b++) {
      const [k0, k1] = bandRanges[b];
      let peak = 0;
      let sum = 0;
      for (let k = k0; k <= k1; k++) {
        sum += mag[k];
        if (mag[k] > peak) peak = mag[k];
      }
      const val = (sum / (k1 - k0 + 1)) * 0.6 + peak * 0.4;
      bands[b] = Math.log1p(val * 12);
    }

    rawFrames.push({ rms, low, mid, high, bands });
  }

  const bandScale = new Float32Array(numBands);
  for (let b = 0; b < numBands; b++) {
    bandScale[b] = percentile(rawFrames.map((fr) => fr.bands[b]), 0.985);
  }
  const lowScale = percentile(rawFrames.map((fr) => fr.low), 0.99);
  const midScale = percentile(rawFrames.map((fr) => fr.mid), 0.99);
  const highScale = percentile(rawFrames.map((fr) => fr.high), 0.99);
  const rmsScale = percentile(rawFrames.map((fr) => fr.rms), 0.99);

  const q = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;

  const smoothBands = new Float32Array(numBands);
  let prevLow = 0;
  let prevMidHigh = 0;
  let kickEnv = 0;
  let snareEnv = 0;
  let smoothLow = 0;
  let smoothMid = 0;
  let smoothHigh = 0;
  let smoothRms = 0;

  const frames = [];
  for (let i = 0; i < rawFrames.length; i++) {
    const rf = rawFrames[i];
    const lowN = Math.min(1, rf.low / lowScale);
    const midN = Math.min(1, rf.mid / midScale);
    const highN = Math.min(1, rf.high / highScale);
    const rmsN = Math.min(1, rf.rms / rmsScale);

    smoothLow =
      lowN > smoothLow
        ? smoothLow * env.lowAttack + lowN * (1 - env.lowAttack)
        : smoothLow * env.lowRelease + lowN * (1 - env.lowRelease);
    smoothMid =
      midN > smoothMid
        ? smoothMid * env.midAttack + midN * (1 - env.midAttack)
        : smoothMid * env.midRelease + midN * (1 - env.midRelease);
    smoothHigh =
      highN > smoothHigh
        ? smoothHigh * env.highAttack + highN * (1 - env.highAttack)
        : smoothHigh * env.highRelease + highN * (1 - env.highRelease);
    smoothRms =
      rmsN > smoothRms
        ? smoothRms * env.rmsAttack + rmsN * (1 - env.rmsAttack)
        : smoothRms * env.rmsRelease + rmsN * (1 - env.rmsRelease);

    const lowFlux = Math.max(0, lowN - prevLow);
    const midHighN = midN * 0.45 + highN * 0.55;
    const mhFlux = Math.max(0, midHighN - prevMidHigh);
    prevLow = lowN;
    prevMidHigh = midHighN;

    const kickTrig = lowFlux > env.kickThresh ? Math.min(1, lowFlux * env.kickGain) : 0;
    const snareTrig = mhFlux > env.snareThresh ? Math.min(1, mhFlux * env.snareGain) : 0;
    kickEnv = Math.max(kickTrig, kickEnv * env.kickDecay);
    snareEnv = Math.max(snareTrig, snareEnv * env.snareDecay);

    const outBands = [];
    for (let b = 0; b < numBands; b++) {
      const target = Math.min(1, rf.bands[b] / bandScale[b]);
      smoothBands[b] =
        target > smoothBands[b]
          ? smoothBands[b] * env.bandAttack + target * (1 - env.bandAttack)
          : smoothBands[b] * env.bandRelease + target * (1 - env.bandRelease);
      outBands.push(q(smoothBands[b]));
    }

    frames.push({
      rms: q(smoothRms),
      low: q(smoothLow),
      mid: q(smoothMid),
      high: q(smoothHigh),
      kick: q(kickEnv),
      snare: q(snareEnv),
      bands: outBands,
    });
  }

  const payload = {
    fps,
    bpm,
    beatsPerBar,
    numBands,
    preset: presetName,
    duration: Number(duration.toFixed(3)),
    frameCount,
    frames,
  };

  fs.writeFileSync(analysisJson, JSON.stringify(payload));
  const sizeKB = (fs.statSync(analysisJson).size / 1024).toFixed(1);
  console.log(`Wrote ${path.relative(process.cwd(), analysisJson)} (${sizeKB} KB, ${frames.length} frames).`);
}
