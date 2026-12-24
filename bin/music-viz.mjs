#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));

function printHelp() {
  console.log(`music-viz v${pkg.version}

Usage:
  music-viz init <target-dir> [options]    Scaffold a new standalone Three.js music video repo
  music-viz analyze [options]              Analyze source WAV into preview.mp3 + analysis.json
  music-viz extract [options]              Extract universal signals from .dawproject + WAV/stems
  music-viz inspect-glb <model.glb>        Inspect GLB bones, local AABBs, rest axes & clip strides
  music-viz render [options]               Render 1080p60 BT.709 MP4, stills, or thumbnails

Run "music-viz <command> --help" for command-specific options.
`);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];

  if (!cmd || cmd === '--help' || cmd === '-h') {
    printHelp();
    return;
  }
  if (cmd === '--version' || cmd === '-v') {
    console.log(pkg.version);
    return;
  }

  const rest = argv.slice(1);
  if (cmd === 'init') {
    const { runInit } = await import('./commands/init.mjs');
    await runInit(rest, { pkgRoot: PKG_ROOT });
  } else if (cmd === 'analyze') {
    const { runAnalyze } = await import('./commands/analyze.mjs');
    await runAnalyze(rest, { pkgRoot: PKG_ROOT });
  } else if (cmd === 'extract') {
    const { runExtract } = await import('./commands/extract.mjs');
    await runExtract(rest, { pkgRoot: PKG_ROOT });
  } else if (cmd === 'inspect-glb') {
    const { runInspectGlb } = await import('./commands/inspect-glb.mjs');
    await runInspectGlb(rest);
  } else if (cmd === 'render') {
    const { runRender } = await import('./commands/render.mjs');
    await runRender(rest, { pkgRoot: PKG_ROOT });
  } else {
    console.error(`Unknown command: ${cmd}\n`);
    printHelp();
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
