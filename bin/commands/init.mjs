import fs from 'node:fs';
import path from 'node:path';

function slugify(str) {
  return String(str || 'music-video')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'music-video';
}

function printHelp() {
  console.log(`Usage: music-viz init <target-dir> [options]

Options:
  --title <name>        Track title (default: folder name)
  --artist <name>       Artist name (default: Monquixote)
  --subtitle <text>     Subtitle text (default: Weekly Beats)
  --bpm <number>        Track BPM (default: 120)
  --beats-per-bar <n>   Beats per bar (default: 4)
  --wav <path>          Source WAV to copy into resources/
  --slug <slug>         Repo / GitHub Pages slug (default: slugified title)
  --theme <name>        HUD theme: neon | arrakis | cavern (default: neon)
  --lib-ref <ref>       Dependency spec for @monquixote/music-viz (default: relative file: path)
  --force               Overwrite existing files in target directory
  -h, --help            Show this help
`);
}

function parseArgs(argv) {
  const opts = {
    targetDir: null,
    title: null,
    artist: 'Monquixote',
    subtitle: 'Weekly Beats',
    bpm: 120,
    beatsPerBar: 4,
    wav: null,
    slug: null,
    theme: 'neon',
    libRef: null,
    force: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--title') opts.title = argv[++i];
    else if (a === '--artist') opts.artist = argv[++i];
    else if (a === '--subtitle') opts.subtitle = argv[++i];
    else if (a === '--bpm') opts.bpm = Number.parseFloat(argv[++i]);
    else if (a === '--beats-per-bar') opts.beatsPerBar = Number.parseInt(argv[++i], 10);
    else if (a === '--wav') opts.wav = argv[++i];
    else if (a === '--slug') opts.slug = argv[++i];
    else if (a === '--theme') opts.theme = argv[++i];
    else if (a === '--lib-ref') opts.libRef = argv[++i];
    else if (a === '--force') opts.force = true;
    else if (!a.startsWith('-') && !opts.targetDir) opts.targetDir = a;
    else throw new Error(`Unknown option: ${a}`);
  }
  return opts;
}

function walkFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else {
      results.push(path.relative(baseDir, full));
    }
  }
  return results;
}

function renderTemplate(content, vars) {
  return content.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, key) =>
    key in vars ? String(vars[key]) : `{{${key}}}`
  );
}

export async function runInit(argv, { pkgRoot }) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.targetDir) {
    printHelp();
    if (!opts.help) process.exit(1);
    return;
  }

  const validThemes = new Set(['neon', 'arrakis', 'cavern']);
  if (!validThemes.has(opts.theme)) {
    throw new Error(`Invalid --theme "${opts.theme}". Expected neon, arrakis, or cavern.`);
  }

  const targetAbs = path.resolve(opts.targetDir);
  const title = opts.title || path.basename(targetAbs);
  const slug = opts.slug || slugify(title);
  const relLibPath = path.relative(targetAbs, pkgRoot).split(path.sep).join('/') || '.';
  const libRef = opts.libRef || `file:${relLibPath}`;

  let sourceWav = 'resources/track.wav';
  if (opts.wav) {
    const wavAbs = path.resolve(opts.wav);
    if (!fs.existsSync(wavAbs)) {
      throw new Error(`WAV file not found: ${wavAbs}`);
    }
    const wavName = path.basename(wavAbs);
    sourceWav = `resources/${wavName}`;
    fs.mkdirSync(path.join(targetAbs, 'resources'), { recursive: true });
    fs.copyFileSync(wavAbs, path.join(targetAbs, sourceWav));
  }

  const vars = {
    title,
    titleUpper: title.toUpperCase(),
    artist: opts.artist,
    artistUpper: opts.artist.toUpperCase(),
    subtitle: opts.subtitle,
    bpm: opts.bpm,
    beatsPerBar: opts.beatsPerBar,
    slug,
    theme: opts.theme,
    libRef,
    sourceWav,
    outFile: `output/${slug}-1080p60.mp4`,
  };

  const tmplRoot = path.join(pkgRoot, 'templates', 'video-project');
  const files = walkFiles(tmplRoot);

  fs.mkdirSync(path.join(targetAbs, 'resources'), { recursive: true });
  fs.mkdirSync(path.join(targetAbs, 'output'), { recursive: true });
  fs.mkdirSync(path.join(targetAbs, 'public', 'audio'), { recursive: true });

  for (const rel of files) {
    const srcPath = path.join(tmplRoot, rel);
    const outRel = rel.endsWith('.tmpl') ? rel.slice(0, -5) : rel;
    const outPath = path.join(targetAbs, outRel);

    if (fs.existsSync(outPath) && !opts.force) {
      throw new Error(`File already exists (use --force to overwrite): ${outPath}`);
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const raw = fs.readFileSync(srcPath, 'utf8');
    fs.writeFileSync(outPath, renderTemplate(raw, vars), 'utf8');
  }

  console.log(`Scaffolded "${title}" (${slug}) at ${targetAbs}`);
  console.log(`
Next steps:
  1. cd ${opts.targetDir}
  2. ${opts.wav ? '# WAV copied to ' + sourceWav : `Place your master WAV at ${sourceWav}`}
  3. npm install
  4. npm run analyze
  5. npm run dev
  6. npm run stills && npm run render

Tip: Before pushing to GitHub Pages CI, swap "${libRef}" in package.json
     to "github:monquixote/musicViz" so GitHub Actions can install it.
`);
}
