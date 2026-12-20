/**
 * Universal isomorphic `.dawproject` parser (Node 20+ & Browser).
 * Auto-discovers transport, markers, track hierarchy, parameter names, loop-unrolled MIDI tracks,
 * automatic drum/percussion key splits, automation curves, and embedded audio stems.
 */

import { openZip } from './zip.js';
import { parseXml, findChild, findChildren, walkXml } from './xml.js';
import { decodeWav } from './wav.js';
import { extractStemFeatures } from './audioFeatures.js';

const GM_DRUM_NAMES = {
  35: 'Acoustic Bass Drum',
  36: 'Kick',
  37: 'Side Stick',
  38: 'Snare',
  39: 'Hand Clap',
  40: 'Electric Snare',
  41: 'Low Floor Tom',
  42: 'Closed Hi-Hat',
  43: 'High Floor Tom',
  44: 'Pedal Hi-Hat',
  45: 'Low Tom',
  46: 'Open Hi-Hat',
  47: 'Low-Mid Tom',
  48: 'Hi-Mid Tom',
  49: 'Crash 1',
  50: 'High Tom',
  51: 'Ride 1',
  52: 'China',
  53: 'Ride Bell',
  54: 'Tambourine',
  55: 'Splash',
  56: 'Cowbell',
  57: 'Crash 2',
  59: 'Ride 2',
  60: 'Hi Bongo',
  64: 'Low Conga',
  69: 'Cabasa',
  70: 'Maracas',
};

const CC_NAMES = {
  1: 'Mod Wheel',
  2: 'Breath',
  4: 'Foot',
  5: 'Portamento Time',
  7: 'Volume',
  10: 'Pan',
  11: 'Expression',
  64: 'Sustain',
  71: 'Resonance',
  72: 'Release',
  73: 'Attack',
  74: 'Filter Cutoff',
  91: 'Reverb',
  93: 'Chorus',
};

const PARAM_TAGS = new Set([
  'Parameter',
  'RealParameter',
  'BoolParameter',
  'IntegerParameter',
  'EnumParameter',
  'Volume',
  'Pan',
  'Freq',
  'Gain',
  'Q',
  'Enabled',
  'Mute',
  'Tempo',
  'Send',
]);

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function round4(v) {
  return Math.round(v * 10000) / 10000;
}

function parseNum(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number.parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

function collectTracksAndParams(structureNode) {
  const tracks = [];
  const trackMap = new Map();
  const parameters = {};

  function indexParameters(node, trackId, deviceName = '') {
    let currentDevice = deviceName;
    if (node.attrs?.deviceName || node.tag === 'Equalizer' || node.tag === 'Compressor') {
      currentDevice = node.attrs?.name || node.attrs?.deviceName || node.tag;
    }
    if (node.attrs?.id && PARAM_TAGS.has(node.tag)) {
      parameters[node.attrs.id] = {
        id: node.attrs.id,
        name: node.attrs.name || node.tag,
        tag: node.tag,
        trackId,
        deviceName: currentDevice,
        min: node.attrs.min !== undefined ? parseNum(node.attrs.min) : null,
        max: node.attrs.max !== undefined ? parseNum(node.attrs.max) : null,
        unit: node.attrs.unit || '',
      };
    }
    for (let i = 0; i < node.children.length; i++) {
      indexParameters(node.children[i], trackId, currentDevice);
    }
  }

  function visitTrack(trackNode, parentId = null, pathPrefix = '') {
    const id = trackNode.attrs.id;
    const name = trackNode.attrs.name || id || 'Untitled Track';
    const path = pathPrefix ? `${pathPrefix} / ${name}` : name;
    const contentType = trackNode.attrs.contentType || '';
    const color = trackNode.attrs.color || null;

    let pan = 0.5;
    let mute = false;
    let volume = 1.0;
    const devices = [];

    const channel = findChild(trackNode, 'Channel');
    if (channel) {
      const panNode = findChild(channel, 'Pan');
      if (panNode?.attrs?.value !== undefined) pan = parseNum(panNode.attrs.value, 0.5);
      const muteNode = findChild(channel, 'Mute');
      if (muteNode?.attrs?.value !== undefined) mute = muteNode.attrs.value === 'true';
      const volNode = findChild(channel, 'Volume');
      if (volNode?.attrs?.value !== undefined) volume = parseNum(volNode.attrs.value, 1.0);
      const devContainer = findChild(channel, 'Devices');
      if (devContainer) {
        for (const d of devContainer.children) {
          if (d.attrs?.deviceName || d.attrs?.name) {
            devices.push(d.attrs.name || d.attrs.deviceName);
          }
        }
      }
      indexParameters(channel, id);
    }

    const track = {
      id,
      name,
      parentId,
      groupName: pathPrefix || null,
      path,
      contentType,
      color,
      pan: round3(pan),
      mute,
      volume: round3(volume),
      devices,
      isGroup: contentType.split(/\s+/).includes('tracks'),
    };
    tracks.push(track);
    trackMap.set(id, track);

    // Recurse into nested child tracks inside group tracks
    const childTracks = findChildren(trackNode, 'Track');
    for (const ct of childTracks) {
      visitTrack(ct, id, path);
    }
  }

  if (structureNode) {
    const topTracks = findChildren(structureNode, 'Track');
    for (const t of topTracks) visitTrack(t, null, '');
  }

  return { tracks, trackMap, parameters };
}

function unrollMidiClips(laneNode, secPerBeat) {
  const clipsContainer = findChild(laneNode, 'Clips');
  if (!clipsContainer) return [];

  const notes = [];
  const clipNodes = findChildren(clipsContainer, 'Clip');

  for (const clip of clipNodes) {
    if (clip.attrs.enable === 'false') continue;
    const clipTime = parseNum(clip.attrs.time, 0);
    const clipDur = parseNum(clip.attrs.duration, 0);
    if (clipDur <= 0) continue;
    const playStart = parseNum(clip.attrs.playStart, 0);
    const hasLoop =
      clip.attrs.loopStart !== undefined &&
      clip.attrs.loopEnd !== undefined &&
      parseNum(clip.attrs.loopEnd) > parseNum(clip.attrs.loopStart);
    const loopStart = hasLoop ? parseNum(clip.attrs.loopStart) : 0;
    const loopEnd = hasLoop ? parseNum(clip.attrs.loopEnd) : 0;
    const loopLen = loopEnd - loopStart;

    const noteNodes = [];
    walkXml(clip, (n) => {
      if (n.tag === 'Note') noteNodes.push(n);
    });

    for (const nm of noteNodes) {
      const noteTime = parseNum(nm.attrs.time, 0);
      const noteDur = parseNum(nm.attrs.duration, 0.25);
      const key = Number.parseInt(nm.attrs.key ?? '60', 10);
      const vel = parseNum(nm.attrs.vel, 0.8);

      if (hasLoop) {
        if (noteTime < loopStart - 1e-6 || noteTime >= loopEnd - 1e-6) continue;
        const maxK = Math.ceil((clipDur + playStart) / loopLen) + 1;
        for (let k = -1; k <= maxK; k++) {
          const absBeat = clipTime + (noteTime - playStart) + k * loopLen;
          if (absBeat >= clipTime - 1e-6 && absBeat < clipTime + clipDur - 1e-6) {
            const clippedBeatDur = Math.min(noteDur, clipTime + clipDur - absBeat);
            if (clippedBeatDur > 0.005) {
              notes.push({
                t: round4(absBeat * secPerBeat),
                dur: round4(clippedBeatDur * secPerBeat),
                key,
                vel: round3(vel),
              });
            }
          }
        }
      } else {
        const absBeat = clipTime + (noteTime - playStart);
        if (absBeat >= clipTime - 1e-6 && absBeat < clipTime + clipDur - 1e-6) {
          const clippedBeatDur = Math.min(noteDur, clipTime + clipDur - absBeat);
          if (clippedBeatDur > 0.005) {
            notes.push({
              t: round4(absBeat * secPerBeat),
              dur: round4(clippedBeatDur * secPerBeat),
              key,
              vel: round3(vel),
            });
          }
        }
      }
    }
  }

  notes.sort((a, b) => a.t - b.t || a.key - b.key);
  // Deduplicate exact (t, key) overlaps
  const deduped = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.t - n.t) < 0.002 && prev.key === n.key) continue;
    deduped.push(n);
  }
  return deduped;
}

function dedupeOnsets(times) {
  if (times.length === 0) return [];
  const sorted = [...times].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    if (out.length === 0 || t - out[out.length - 1] > 0.01) {
      out.push(round4(t));
    }
  }
  return out;
}

function classifyPercussive(notes, trackName) {
  if (notes.length === 0) return false;
  const lower = (trackName || '').toLowerCase();
  if (/\b(drum|drums|perc|percussion|kit|jingle|shaker|hat|kick|snare|massive)\b/.test(lower)) {
    return true;
  }
  const durs = notes.map((n) => n.dur).sort((a, b) => a - b);
  const medianDur = durs[Math.floor(durs.length * 0.5)];
  const keys = notes.map((n) => n.key).sort((a, b) => a - b);
  const medianKey = keys[Math.floor(keys.length * 0.5)];
  const distinctKeys = new Set(keys);
  return medianDur <= 0.18 && distinctKeys.size <= 16 && medianKey >= 35 && medianKey <= 59;
}

function extractAudioClipRefs(laneNode, secPerBeat) {
  const clipsContainer = findChild(laneNode, 'Clips');
  if (!clipsContainer) return [];
  const refs = [];

  for (const clip of findChildren(clipsContainer, 'Clip')) {
    if (clip.attrs.enable === 'false') continue;
    const clipTime = parseNum(clip.attrs.time, 0);
    const clipDur = parseNum(clip.attrs.duration, 0);
    const playStart = parseNum(clip.attrs.playStart, 0);
    if (clipDur <= 0) continue;

    let filePath = null;
    walkXml(clip, (n) => {
      if (!filePath && n.tag === 'File' && n.attrs?.path) {
        filePath = n.attrs.path;
      }
    });
    if (!filePath) continue;

    refs.push({
      startSec: clipTime * secPerBeat,
      endSec: (clipTime + clipDur) * secPerBeat,
      playStartSec: playStart * secPerBeat,
      path: filePath,
    });
  }

  refs.sort((a, b) => a.startSec - b.startSec);
  return refs;
}

function extractAutomationPoints(laneNode, secPerBeat, track, parameters) {
  const out = [];
  walkXml(laneNode, (node) => {
    if (node.tag !== 'Points') return;
    const target = findChild(node, 'Target');
    if (!target) return;
    const ta = target.attrs || {};

    const rawPts = [];
    for (const rp of findChildren(node, 'RealPoint')) {
      rawPts.push({
        t: round4(parseNum(rp.attrs.time, 0) * secPerBeat),
        v: parseNum(rp.attrs.value, 0),
      });
    }
    if (rawPts.length === 0) return;
    rawPts.sort((a, b) => a.t - b.t);

    let key = 'unknown';
    let label = 'Automation';
    let kindTag = 'param';
    let paramMeta = null;

    if (ta.parameter) {
      paramMeta = parameters[ta.parameter] || null;
      key = `param:${ta.parameter}`;
      label = paramMeta
        ? (paramMeta.deviceName ? `${paramMeta.deviceName} ${paramMeta.name}` : paramMeta.name)
        : `Param ${ta.parameter}`;
      kindTag = 'param';
    } else if (ta.expression === 'channelController' && ta.controller !== undefined) {
      const ccNum = Number.parseInt(ta.controller, 10);
      key = `cc:${ccNum}`;
      label = CC_NAMES[ccNum] ? `CC${ccNum} ${CC_NAMES[ccNum]}` : `CC${ccNum}`;
      kindTag = 'cc';
    } else if (ta.expression) {
      key = `expr:${ta.expression}`;
      label = ta.expression;
      kindTag = 'expr';
    } else {
      return;
    }

    // Normalize curve values to 0..1 when parameter range isn't already normalized
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (let i = 0; i < rawPts.length; i++) {
      if (rawPts[i].v < minVal) minVal = rawPts[i].v;
      if (rawPts[i].v > maxVal) maxVal = rawPts[i].v;
    }

    let points = rawPts;
    if (minVal < -0.001 || maxVal > 1.001) {
      const pMin = paramMeta?.min !== null && paramMeta?.min !== undefined ? paramMeta.min : minVal;
      const pMax = paramMeta?.max !== null && paramMeta?.max !== undefined ? paramMeta.max : maxVal;
      const span = Math.max(1e-6, pMax - pMin);
      points = rawPts.map((p) => ({
        t: p.t,
        v: round4(Math.max(0, Math.min(1, (p.v - pMin) / span))),
      }));
    } else {
      points = rawPts.map((p) => ({ t: p.t, v: round4(p.v) }));
    }

    out.push({
      trackId: track.id,
      trackName: track.name,
      key,
      kindTag,
      label,
      target: ta,
      points,
    });
  });

  // Deduplicate identical (trackId, key) lanes keeping the one with the most points
  const byKey = new Map();
  for (const lane of out) {
    const prev = byKey.get(lane.key);
    if (!prev || lane.points.length > prev.points.length) {
      byKey.set(lane.key, lane);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Parses a `.dawproject` ZIP archive into normalized metadata, markers, tracks, MIDI,
 * automation curves, and embedded audio stem features.
 *
 * @param {ArrayBuffer | Uint8Array} input
 * @param {object} [options]
 * @param {number} [options.fps=60]
 * @param {number} [options.durationSec] - explicit total duration (defaults to detected content max)
 * @param {boolean} [options.includeAudio=true] - decode embedded WAV stems into 60Hz envelopes/transients
 * @param {boolean} [options.includeWaves=false] - also extract 32-sample oscilloscope waveforms for embedded audio
 * @param {boolean} [options.includeMuted=true]
 */
export async function parseDawProject(input, options = {}) {
  const fps = options.fps ?? 60;
  const includeAudio = options.includeAudio ?? true;
  const includeWaves = options.includeWaves ?? false;
  const includeMuted = options.includeMuted ?? true;

  const zip = openZip(input);
  if (!zip.has('project.xml')) {
    throw new Error('Invalid .dawproject archive: missing project.xml.');
  }

  const xmlText = await zip.readText('project.xml');
  const root = parseXml(xmlText);
  const projectNode = root.tag === 'Project' ? root : findChild(root, 'Project');
  if (!projectNode) {
    throw new Error('Invalid project.xml: missing <Project> root element.');
  }

  const appNode = findChild(projectNode, 'Application');
  const transportNode = findChild(projectNode, 'Transport');
  const tempoNode = transportNode ? findChild(transportNode, 'Tempo') : null;
  const tsNode = transportNode ? findChild(transportNode, 'TimeSignature') : null;

  const bpm = parseNum(tempoNode?.attrs?.value, 120);
  const numerator = Number.parseInt(tsNode?.attrs?.numerator ?? '4', 10);
  const denominator = Number.parseInt(tsNode?.attrs?.denominator ?? '4', 10);
  const secPerBeat = 60 / bpm;

  const project = {
    version: projectNode.attrs.version || '1.0',
    application: appNode?.attrs?.name || 'Unknown DAW',
    applicationVersion: appNode?.attrs?.version || '',
    bpm,
    beatsPerBar: numerator,
    beatUnit: denominator,
    secPerBeat,
    barSec: secPerBeat * numerator,
  };

  const { tracks, trackMap, parameters } = collectTracksAndParams(findChild(projectNode, 'Structure'));

  // Parse arrangement markers & lanes
  const arrangement = findChild(projectNode, 'Arrangement');
  const markers = [];
  if (arrangement) {
    const markersNode = findChild(arrangement, 'Markers');
    if (markersNode) {
      for (const m of findChildren(markersNode, 'Marker')) {
        const beat = parseNum(m.attrs.time, 0);
        const bar = Math.floor(beat / numerator) + 1;
        markers.push({
          name: m.attrs.name || `Bar ${bar}`,
          beat: round3(beat),
          bar,
          barFloat: round3(beat / numerator + 1),
          timeSec: round4(beat * secPerBeat),
          color: m.attrs.color || null,
        });
      }
      markers.sort((a, b) => a.beat - b.beat);
    }
  }

  const midiTracks = [];
  const audioTracks = [];
  const automations = [];
  const rawAudioWork = [];
  let maxDurationSec = 0;

  // Walk direct track <Lanes track="id..."> inside <Arrangement><Lanes>
  const topLanes = arrangement ? findChild(arrangement, 'Lanes') : null;
  const trackLanes = topLanes ? findChildren(topLanes, 'Lanes') : [];

  for (const laneNode of trackLanes) {
    const trackId = laneNode.attrs.track;
    const track = trackMap.get(trackId);
    if (!track) continue;
    if (!includeMuted && track.mute) continue;

    // 1) Automation curves inside this track's lanes
    const laneAutos = extractAutomationPoints(laneNode, secPerBeat, track, parameters);
    for (const a of laneAutos) {
      automations.push(a);
      const lastPt = a.points[a.points.length - 1];
      if (lastPt && lastPt.t > maxDurationSec) maxDurationSec = lastPt.t;
    }

    // 2) MIDI notes
    const notes = unrollMidiClips(laneNode, secPerBeat);
    if (notes.length > 0) {
      const lastN = notes[notes.length - 1];
      if (lastN.t + lastN.dur > maxDurationSec) maxDurationSec = lastN.t + lastN.dur;

      const isPerc = classifyPercussive(notes, track.name);
      const keyCounts = new Map();
      const byKeyTimes = new Map();
      for (const n of notes) {
        keyCounts.set(n.key, (keyCounts.get(n.key) || 0) + 1);
        if (!byKeyTimes.has(n.key)) byKeyTimes.set(n.key, []);
        byKeyTimes.get(n.key).push(n.t);
      }

      const keySplits = [];
      if (isPerc) {
        const sortedKeys = Array.from(keyCounts.keys()).sort((a, b) => a - b);
        for (const k of sortedKeys) {
          keySplits.push({
            key: k,
            name: GM_DRUM_NAMES[k] || `Note ${k}`,
            times: dedupeOnsets(byKeyTimes.get(k)),
          });
        }
      }

      midiTracks.push({
        trackId: track.id,
        trackName: track.name,
        groupName: track.groupName,
        color: track.color,
        isPercussive: isPerc,
        notes,
        onsets: dedupeOnsets(notes.map((n) => n.t)),
        keySplits,
      });
    }

    // 3) Embedded audio clip references
    const clipRefs = extractAudioClipRefs(laneNode, secPerBeat);
    if (clipRefs.length > 0) {
      for (const ref of clipRefs) {
        if (ref.endSec > maxDurationSec) maxDurationSec = ref.endSec;
      }
      if (includeAudio) {
        rawAudioWork.push({ track, clipRefs });
      } else {
        audioTracks.push({
          trackId: track.id,
          trackName: track.name,
          groupName: track.groupName,
          color: track.color,
          pan: track.pan,
          clipCount: clipRefs.length,
          clipRanges: clipRefs.map((r) => [round4(r.startSec), round4(r.endSec)]),
          features: null,
        });
      }
    }
  }

  const duration = Math.max(options.durationSec ?? maxDurationSec, 0.1);
  const frameCount = Math.ceil(duration * fps);

  // Decode embedded WAV files (cached per path inside the archive) and extract 60Hz features
  if (includeAudio && rawAudioWork.length > 0) {
    const wavCache = new Map();
    for (const item of rawAudioWork) {
      const resolvedClips = [];
      for (const ref of item.clipRefs) {
        if (!wavCache.has(ref.path)) {
          if (zip.has(ref.path)) {
            const bytes = await zip.readBytes(ref.path);
            try {
              wavCache.set(ref.path, decodeWav(bytes));
            } catch {
              wavCache.set(ref.path, null);
            }
          } else {
            wavCache.set(ref.path, null);
          }
        }
        const wav = wavCache.get(ref.path);
        if (wav) {
          resolvedClips.push({
            startSec: ref.startSec,
            endSec: ref.endSec,
            playStartSec: ref.playStartSec,
            audio: wav,
          });
        }
      }

      const features =
        resolvedClips.length > 0
          ? extractStemFeatures(resolvedClips, {
              fps,
              frameCount,
              includeWave: includeWaves,
            })
          : null;

      audioTracks.push({
        trackId: item.track.id,
        trackName: item.track.name,
        groupName: item.track.groupName,
        color: item.track.color,
        pan: item.track.pan,
        clipCount: item.clipRefs.length,
        clipRanges: item.clipRefs.map((r) => [round4(r.startSec), round4(r.endSec)]),
        features,
      });
    }
  }

  return {
    project,
    tracks,
    markers,
    parameters,
    midiTracks,
    audioTracks,
    automations,
    duration: round4(duration),
    fps,
    frameCount,
  };
}
