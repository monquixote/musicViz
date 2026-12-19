import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BIN = path.join(REPO_ROOT, 'bin', 'music-viz.mjs');

function run(cmd, args, cwd) {
  console.log(`> ${cmd} ${args.join(' ')} (cwd=${cwd})`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-viz-smoke-'));
  console.log(`Running E2E smoke test in ${tmpDir}`);

  try {
    // 1. Scaffold a new project
    run('node', [BIN, 'init', tmpDir, '--title', 'Smoke Test', '--bpm', '120', '--theme', 'neon'], REPO_ROOT);

    // 2. Link local node_modules + @monquixote/music-viz for fast offline smoke testing
    const nmDir = path.join(tmpDir, 'node_modules');
    fs.mkdirSync(path.join(nmDir, '@monquixote'), { recursive: true });
    fs.symlinkSync(REPO_ROOT, path.join(nmDir, '@monquixote', 'music-viz'), 'dir');
    for (const pkg of ['three', 'vite', 'playwright-core']) {
      fs.symlinkSync(path.join(REPO_ROOT, 'node_modules', pkg), path.join(nmDir, pkg), 'dir');
    }
    fs.mkdirSync(path.join(nmDir, '.bin'), { recursive: true });
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules', '.bin', 'vite'), path.join(nmDir, '.bin', 'vite'));

    // 3. Synthesize a 3-second rhythmic stereo WAV via ffmpeg
    const wavPath = path.join(tmpDir, 'resources', 'track.wav');
    run(
      'ffmpeg',
      [
        '-y',
        '-v', 'error',
        '-f', 'lavfi',
        '-i', "aevalsrc='0.6*sin(2*PI*55*t)*exp(-mod(t,0.5)*12)+0.25*sin(2*PI*440*t)*(0.5+0.5*sin(2*PI*2*t))':s=44100:d=3",
        '-ac', '2',
        wavPath,
      ],
      tmpDir
    );

    // 4. Run analyze
    run('node', [BIN, 'analyze'], tmpDir);
    assert.ok(fs.existsSync(path.join(tmpDir, 'public', 'audio', 'preview.mp3')), 'preview.mp3 missing');
    assert.ok(fs.existsSync(path.join(tmpDir, 'public', 'audio', 'analysis.json')), 'analysis.json missing');

    // 5. Build with Vite
    run(path.join(nmDir, '.bin', 'vite'), ['build'], tmpDir);
    assert.ok(fs.existsSync(path.join(tmpDir, 'dist', 'index.html')), 'dist/index.html missing');

    // 6. Render QA stills
    run('node', [BIN, 'render', '--stills'], tmpDir);
    const still1 = path.join(tmpDir, 'output', 'stills', '01-intro.png');
    const still2 = path.join(tmpDir, 'output', 'stills', '02-mid.png');
    assert.ok(fs.existsSync(still1) && fs.statSync(still1).size > 5000, '01-intro.png missing or too small');
    assert.ok(fs.existsSync(still2) && fs.statSync(still2).size > 5000, '02-mid.png missing or too small');

    // 7. Render thumbnails
    run('node', [BIN, 'render', '--thumb'], tmpDir);
    const thumbClean = path.join(tmpDir, 'output', 'youtube-thumbnail.png');
    const thumbTitled = path.join(tmpDir, 'output', 'youtube-thumbnail-titled.png');
    assert.ok(fs.existsSync(thumbClean) && fs.statSync(thumbClean).size > 5000, 'youtube-thumbnail.png missing');
    assert.ok(fs.existsSync(thumbTitled) && fs.statSync(thumbTitled).size > 5000, 'youtube-thumbnail-titled.png missing');

    // 8. Render 1s BT.709 1080p60 MP4
    const mp4Path = path.join(tmpDir, 'output', 'smoke.mp4');
    run('node', [BIN, 'render', '--duration', '1', '--out', mp4Path], tmpDir);
    assert.ok(fs.existsSync(mp4Path) && fs.statSync(mp4Path).size > 10000, 'smoke.mp4 missing or too small');

    // 9. Verify stream metadata via ffprobe
    const probeJson = execFileSync(
      'ffprobe',
      ['-v', 'quiet', '-print_format', 'json', '-show_streams', mp4Path],
      { encoding: 'utf8' }
    );
    const probe = JSON.parse(probeJson);
    const video = probe.streams.find((s) => s.codec_type === 'video');
    const audio = probe.streams.find((s) => s.codec_type === 'audio');
    assert.ok(video, 'video stream missing');
    assert.ok(audio, 'audio stream missing');
    assert.equal(video.codec_name, 'h264');
    assert.equal(video.width, 1920);
    assert.equal(video.height, 1080);
    assert.equal(video.r_frame_rate, '60/1');
    assert.equal(video.color_space, 'bt709');
    assert.equal(audio.codec_name, 'aac');

    console.log('E2E smoke test PASSED (init -> analyze -> build -> stills -> thumb -> 1080p60 BT.709 MP4).');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
