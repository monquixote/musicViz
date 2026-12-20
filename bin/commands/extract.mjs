import fs from 'node:fs';
import path from 'node:path';
import { extractSignals } from '../../src/signals/index.js';

function printHelp() {
  console.log(`Usage: music-viz extract [options]

Extracts normalized signals from a .dawproject archive, optional master WAV (pure-JS 16-band FFT),
and optional bounced audio stems into signals.json + signals.bin (+ analysis.json if --wav is given).

Options:
  --daw <path>          Path to .dawproject file
  --wav <path>          Path to master WAV file (computes 16-band FFT analysis.json)
  --stem <name>=<path>  Extra bounced stem WAV (repeatable, e.g. --stem vocals=vocals.wav)
  --out-dir <dir>       Output directory (default: public/audio)
  --fps <number>        Analysis/feature frame rate (default: 60)
  --bpm <number>        Override BPM when --daw is omitted
  --beats-per-bar <n>   Override beats per bar when --daw is omitted
  --preset <name>       FFT envelope preset: standard | fast | ambient
  --include-waves       Also extract 32-sample oscilloscope waveforms for embedded audio tracks
  --no-audio            Skip decoding embedded WAV stems inside .dawproject
  --list                Print full discovered signal catalog
  -h, --help            Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    daw: null,
    wav: null,
    stems: [],
    outDir: 'public/audio',
    fps: 60,
    bpm: undefined,
    beatsPerBar: undefined,
    preset: undefined,
    includeWaves: false,
    includeAudio: true,
    list: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--daw') opts.daw = argv[++i];
    else if (a === '--wav') opts.wav = argv[++i];
    else if (a === '--stem') {
      const spec = argv[++i];
      const eq = spec ? spec.indexOf('=') : -1;
      if (eq <= 0) throw new Error(`Invalid --stem "${spec}". Expected <name>=<path>.`);
      opts.stems.push({ name: spec.slice(0, eq), file: spec.slice(eq + 1) });
    } else if (a === '--out-dir') opts.outDir = argv[++i];
    else if (a === '--fps') opts.fps = Number.parseFloat(argv[++i]);
    else if (a === '--bpm') opts.bpm = Number.parseFloat(argv[++i]);
    else if (a === '--beats-per-bar') opts.beatsPerBar = Number.parseInt(argv[++i], 10);
    else if (a === '--preset') opts.preset = argv[++i];
    else if (a === '--include-waves') opts.includeWaves = true;
    else if (a === '--no-audio') opts.includeAudio = false;
    else if (a === '--list') opts.list = true;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

export async function runExtract(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    printHelp();
    return;
  }
  if (!opts.daw && !opts.wav && opts.stems.length === 0) {
    throw new Error('Provide at least one input: --daw <file.dawproject>, --wav <master.wav>, or --stem <name>=<file.wav>.');
  }

  const dawproject = opts.daw ? fs.readFileSync(path.resolve(opts.daw)) : undefined;
  const masterWav = opts.wav ? fs.readFileSync(path.resolve(opts.wav)) : undefined;
  const extraStems = {};
  for (const s of opts.stems) {
    extraStems[s.name] = fs.readFileSync(path.resolve(s.file));
  }

  const startMs = Date.now();
  const { bundle, analysis, pack } = await extractSignals({
    dawproject,
    masterWav,
    extraStems,
    fps: opts.fps,
    bpm: opts.bpm,
    beatsPerBar: opts.beatsPerBar,
    preset: opts.preset,
    includeAudio: opts.includeAudio,
    includeWaves: opts.includeWaves,
  });

  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });

  const { manifest, binary } = pack();
  const manifestPath = path.join(outDir, 'signals.json');
  const binPath = path.join(outDir, 'signals.bin');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest), 'utf8');
  fs.writeFileSync(binPath, binary);

  console.log(
    `Extracted ${bundle.catalog.length} signals, ${bundle.markers.length} markers, ${bundle.tracks.length} tracks (${bundle.duration.toFixed(2)}s @ ${bundle.fps}fps) in ${((Date.now() - startMs) / 1000).toFixed(2)}s`
  );
  console.log(`  Wrote ${path.relative(process.cwd(), manifestPath)} (${(fs.statSync(manifestPath).size / 1024).toFixed(1)} KB)`);
  console.log(`  Wrote ${path.relative(process.cwd(), binPath)} (${(fs.statSync(binPath).size / 1024).toFixed(1)} KB)`);

  if (analysis) {
    const analysisPath = path.join(outDir, 'analysis.json');
    fs.writeFileSync(analysisPath, JSON.stringify(analysis), 'utf8');
    console.log(`  Wrote ${path.relative(process.cwd(), analysisPath)} (${(fs.statSync(analysisPath).size / 1024).toFixed(1)} KB)`);
  }

  if (opts.list) {
    console.log('\nDiscovered signals:');
    for (const sig of bundle.catalog) {
      console.log(`  [${sig.kind.padEnd(9)}] ${sig.id.padEnd(28)} ${sig.label}`);
    }
  }
}
