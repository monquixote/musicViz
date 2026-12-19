import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

function printHelp() {
  console.log(`Usage: music-viz render [options]

Renders deterministic 1080p60 BT.709 H.264 + AAC MP4 videos, QA stills, or YouTube thumbnails
via headless Chrome (Metal/ANGLE WebGL) + Playwright + FFmpeg.

Options:
  --config <path>       Config file path (default: music-viz.config.js)
  --fps <number>        Output framerate (default: config.render.fps or 60)
  --width <number>      Viewport/output width (default: config.render.width or 1920)
  --height <number>     Viewport/output height (default: config.render.height or 1080)
  --start <sec>         Start offset in seconds (default: 0)
  --duration <sec>      Duration in seconds (default: track duration - start)
  --out <path>          Output MP4 path (default: config.render.out or output/video-1080p60.mp4)
  --crf <number>        x264 CRF quality (default: config.render.crf or 16)
  --stills              Render configured QA stills to output/stills/
  --at <sec>            Render a single PNG frame at timestamp (seconds)
  --bar <bar>           Render a single PNG frame at bar number
  --thumb               Render clean (+ optional titled) YouTube thumbnail(s)
  --port <number>       Fixed Vite port (default: auto free port)
  --chrome <path>       Custom Chrome executable path
  --dev                 Serve via vite dev instead of dist/ preview
  -h, --help            Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    config: 'music-viz.config.js',
    fps: null,
    width: null,
    height: null,
    start: 0,
    duration: null,
    out: null,
    crf: null,
    stills: false,
    at: null,
    bar: null,
    thumb: false,
    port: null,
    chrome: null,
    dev: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--config') opts.config = argv[++i];
    else if (a === '--fps') opts.fps = Number.parseFloat(argv[++i]);
    else if (a === '--width') opts.width = Number.parseInt(argv[++i], 10);
    else if (a === '--height') opts.height = Number.parseInt(argv[++i], 10);
    else if (a === '--start') opts.start = Number.parseFloat(argv[++i]);
    else if (a === '--duration') opts.duration = Number.parseFloat(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--crf') opts.crf = Number.parseInt(argv[++i], 10);
    else if (a === '--stills') opts.stills = true;
    else if (a === '--at') opts.at = Number.parseFloat(argv[++i]);
    else if (a === '--bar') opts.bar = Number.parseFloat(argv[++i]);
    else if (a === '--thumb') opts.thumb = true;
    else if (a === '--port') opts.port = Number.parseInt(argv[++i], 10);
    else if (a === '--chrome') opts.chrome = argv[++i];
    else if (a === '--dev') opts.dev = true;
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

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 4181;
      srv.close(() => resolve(port));
    });
  });
}

function resolvePlaywright(pkgRoot) {
  const candidates = [
    path.join(process.cwd(), 'package.json'),
    path.join(pkgRoot, 'package.json'),
  ];
  for (const pkgJson of candidates) {
    if (!fs.existsSync(pkgJson)) continue;
    try {
      const req = createRequire(pkgJson);
      return req('playwright-core');
    } catch {
      // try next
    }
  }
  throw new Error('Could not resolve playwright-core. Install it with "npm install -D playwright-core".');
}

function resolveViteBin(pkgRoot) {
  const binName = process.platform === 'win32' ? 'vite.cmd' : 'vite';
  const local = path.resolve('node_modules/.bin', binName);
  if (fs.existsSync(local)) return local;
  const libBin = path.join(pkgRoot, 'node_modules/.bin', binName);
  if (fs.existsSync(libBin)) return libBin;
  throw new Error('Could not find vite binary. Install vite in your project.');
}

function detectChrome(explicitPath) {
  if (explicitPath) return explicitPath;
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  if (process.platform === 'darwin') {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    if (fs.existsSync(macChrome)) return macChrome;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

async function writeChunk(stream, buf) {
  if (!stream.write(buf)) {
    await new Promise((resolve) => stream.once('drain', resolve));
  }
}

export async function runRender(argv, { pkgRoot }) {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return;
  }

  const config = await loadConfig(opts.config);
  const analysisPath = path.resolve('public/audio/analysis.json');
  const analysisMeta = fs.existsSync(analysisPath)
    ? JSON.parse(fs.readFileSync(analysisPath, 'utf8'))
    : null;

  const fps = opts.fps ?? config.render?.fps ?? analysisMeta?.fps ?? 60;
  const width = opts.width ?? config.render?.width ?? 1920;
  const height = opts.height ?? config.render?.height ?? 1080;
  const crf = opts.crf ?? config.render?.crf ?? 16;
  const bpm = config.bpm ?? analysisMeta?.bpm ?? 120;
  const beatsPerBar = config.beatsPerBar ?? analysisMeta?.beatsPerBar ?? 4;
  const barSec = (60 / bpm) * beatsPerBar;
  const totalTrackDuration = config.duration ?? analysisMeta?.duration ?? 10;
  const duration = opts.duration ?? Math.max(0.1, totalTrackDuration - opts.start);

  const port = opts.port ?? (await findFreePort());
  const usePreview = !opts.dev && fs.existsSync(path.resolve('dist/index.html'));
  const viteBin = resolveViteBin(pkgRoot);
  const viteArgs = usePreview
    ? ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
    : ['--host', '127.0.0.1', '--port', String(port), '--strictPort'];

  const { chromium } = resolvePlaywright(pkgRoot);
  const executablePath = detectChrome(opts.chrome);

  console.log(`Starting Vite (${usePreview ? 'preview dist' : 'dev'}) on port ${port}...`);
  const serverProc = spawn(viteBin, viteArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  serverProc.stderr.on('data', (d) => {
    const s = d.toString().trim();
    if (s) console.error('[vite]', s);
  });

  const baseUrl = `http://127.0.0.1:${port}/`;
  const startUrl = opts.thumb ? `${baseUrl}?render=1&hideHud=1` : `${baseUrl}?render=1`;
  let browser;

  try {
    await waitForServer(baseUrl);
    console.log('Launching headless Chrome with WebGL...');
    const launchArgs = [
      '--use-gl=angle',
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []),
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ];
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: launchArgs,
    });

    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });

    page.on('pageerror', (err) => console.error('[pageerror]', err));
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error('[browser error]', msg.text());
    });

    await page.goto(startUrl, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__RENDER_API__), { timeout: 30000 });

    const toSec = (entry) => (entry.sec !== undefined ? entry.sec : (entry.bar - 1) * barSec);

    // Single frame capture (--at or --bar)
    if (opts.at !== null || opts.bar !== null) {
      const targetSec = opts.at !== null ? opts.at : (opts.bar - 1) * barSec;
      const defaultName = opts.at !== null ? `frame-${opts.at}s.png` : `frame-bar${opts.bar}.png`;
      const outPath = path.resolve(opts.out || path.join('output/stills', defaultName));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      await page.evaluate((s) => window.__RENDER_API__.renderAtSeconds(s), targetSec);
      await page.screenshot({ path: outPath, type: 'png' });
      console.log(`Saved frame (${targetSec.toFixed(2)}s): ${outPath}`);
      return;
    }

    // YouTube Thumbnail(s)
    if (opts.thumb) {
      const thumbCfg = config.thumbnail || { sec: Math.min(totalTrackDuration * 0.5, totalTrackDuration) };
      const thumbSec = toSec(thumbCfg);
      const cleanPath = path.resolve('output/youtube-thumbnail.png');
      fs.mkdirSync(path.dirname(cleanPath), { recursive: true });
      await page.evaluate((s) => window.__RENDER_API__.renderAtSeconds(s), thumbSec);
      await page.screenshot({ path: cleanPath, type: 'png' });
      console.log(`Saved YouTube thumbnail: ${cleanPath}`);

      if (thumbCfg.titled !== false) {
        const titledPath = path.resolve('output/youtube-thumbnail-titled.png');
        await page.goto(`${baseUrl}?render=1&thumbTitle=1`, { waitUntil: 'networkidle' });
        await page.waitForFunction(() => Boolean(window.__RENDER_API__), { timeout: 30000 });
        await page.evaluate((s) => window.__RENDER_API__.renderAtSeconds(s), thumbSec);
        await page.screenshot({ path: titledPath, type: 'png' });
        console.log(`Saved titled YouTube thumbnail: ${titledPath}`);
      }
      return;
    }

    // QA Stills
    if (opts.stills) {
      const stillsDir = path.resolve('output/stills');
      fs.mkdirSync(stillsDir, { recursive: true });
      const configuredStills = config.stills && config.stills.length > 0
        ? config.stills
        : [
            { name: '01-start', sec: Math.min(1.0, totalTrackDuration * 0.1) },
            { name: '02-mid', sec: totalTrackDuration * 0.5 },
            { name: '03-end', sec: Math.max(0, totalTrackDuration * 0.85) },
          ];
      for (const m of configuredStills) {
        const sec = toSec(m);
        await page.evaluate((s) => window.__RENDER_API__.renderAtSeconds(s), sec);
        const outPath = path.join(stillsDir, `${m.name}.png`);
        await page.screenshot({ path: outPath, type: 'png' });
        console.log(`Saved still (${sec.toFixed(2)}s): ${outPath}`);
      }
      return;
    }

    // Full / partial video render
    const sourceWav = path.resolve(config.sourceWav || 'resources/track.wav');
    if (!fs.existsSync(sourceWav)) {
      throw new Error(`Source WAV not found for audio muxing: ${sourceWav}`);
    }

    const outPath = path.resolve(opts.out || config.render?.out || 'output/video-1080p60.mp4');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });

    const startFrame = Math.round(opts.start * fps);
    const totalFrames = Math.max(1, Math.round(duration * fps));

    console.log(
      `Rendering ${totalFrames} frames @ ${fps}fps (${width}x${height}, CRF ${crf}, start=${opts.start}s, duration=${duration.toFixed(2)}s) -> ${outPath}`
    );

    const ffArgs = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-r', String(fps),
      '-i', '-',
      '-ss', String(opts.start),
      '-i', sourceWav,
      '-t', String(duration),
      '-c:v', 'libx264',
      '-preset', 'medium',
      '-crf', String(crf),
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-color_range', 'tv',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      '-c:a', 'aac',
      '-b:a', '320k',
      '-shortest',
      outPath,
    ];

    const ffProc = spawn('ffmpeg', ffArgs, { stdio: ['pipe', 'inherit', 'pipe'] });
    let ffStderr = '';
    ffProc.stderr.on('data', (chunk) => {
      ffStderr += chunk.toString();
    });

    const ffDone = new Promise((resolve, reject) => {
      ffProc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited with code ${code}:\n${ffStderr}`));
      });
    });

    const t0 = Date.now();
    for (let i = 0; i < totalFrames; i++) {
      const frameIdx = startFrame + i;
      await page.evaluate((f) => window.__RENDER_API__.renderFrame(f), frameIdx);
      const jpgBuf = await page.screenshot({ type: 'jpeg', quality: 96 });
      await writeChunk(ffProc.stdin, jpgBuf);

      if ((i + 1) % 60 === 0 || i === totalFrames - 1) {
        const elapsed = (Date.now() - t0) / 1000;
        const rate = (i + 1) / Math.max(0.01, elapsed);
        const eta = (totalFrames - (i + 1)) / Math.max(0.01, rate);
        console.log(
          `Progress: ${i + 1}/${totalFrames} frames (${(((i + 1) / totalFrames) * 100).toFixed(1)}%) | ${rate.toFixed(1)} fps | ETA ${eta.toFixed(1)}s`
        );
      }
    }

    ffProc.stdin.end();
    await ffDone;
    console.log(`Render complete: ${outPath}`);
  } finally {
    if (browser) await browser.close();
    serverProc.kill('SIGTERM');
  }
}
