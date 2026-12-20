import test from 'node:test';
import assert from 'node:assert/strict';

import {
  openZip,
  createZip,
  parseXml,
  findChild,
  decodeXmlEntities,
  decodeWav,
  resampleMonoLinear,
  analyzeMasterAudio,
  extractStemFeatures,
  parseDawProject,
  shapeScalar,
  bakeEnvelope,
  packBundle,
  unpackBundle,
  SignalEngine,
  extractSignals,
} from '../src/signals/index.js';

function makeWavBytes({ sampleRate = 48000, channels = 1, bitDepth = 16, isFloat = false, sampleFn }) {
  const durationSec = 1.0;
  const totalFrames = Math.floor(sampleRate * durationSec);
  const bytesPerSample = bitDepth / 8;
  const dataSize = totalFrames * channels * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) bytes[off + i] = str.charCodeAt(i);
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, isFloat ? 3 : 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < totalFrames; i++) {
    const t = i / sampleRate;
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, sampleFn(t, c)));
      if (bitDepth === 16) {
        view.setInt16(pos, Math.round(s * 32767), true);
      } else if (bitDepth === 24) {
        const v = Math.round(s * 8388607);
        bytes[pos] = v & 0xff;
        bytes[pos + 1] = (v >> 8) & 0xff;
        bytes[pos + 2] = (v >> 16) & 0xff;
      } else if (isFloat) {
        view.setFloat32(pos, s, true);
      } else {
        view.setInt32(pos, Math.round(s * 2147483647), true);
      }
      pos += bytesPerSample;
    }
  }
  return bytes;
}

async function deflateRawBytes(inputBytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const wp = writer.write(inputBytes).then(() => writer.close());
  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  await wp;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function makeDeflatedSingleEntryZip(name, textData) {
  const te = new TextEncoder();
  const nameBytes = te.encode(name);
  const raw = te.encode(textData);
  return deflateRawBytes(raw).then((compressed) => {
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 8, true); // DEFLATE
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, 0, true);
    ch.set(nameBytes, 46);

    const cdOffset = lh.length + compressed.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, 1, true);
    ev.setUint16(10, 1, true);
    ev.setUint32(12, ch.length, true);
    ev.setUint32(16, cdOffset, true);

    const out = new Uint8Array(cdOffset + ch.length + eocd.length);
    out.set(lh, 0);
    out.set(compressed, lh.length);
    out.set(ch, cdOffset);
    out.set(eocd, cdOffset + ch.length);
    return out;
  });
}

test('zip reader handles STORE and DEFLATE archives', async () => {
  const storeZip = createZip([
    { name: 'hello.txt', data: 'Hello DAWproject!' },
    { name: 'bin/data.bin', data: new Uint8Array([1, 2, 3, 255]) },
  ]);
  const z1 = openZip(storeZip);
  assert.deepEqual(z1.list(), ['hello.txt', 'bin/data.bin']);
  assert.equal(await z1.readText('hello.txt'), 'Hello DAWproject!');
  assert.deepEqual(Array.from(await z1.readBytes('bin/data.bin')), [1, 2, 3, 255]);

  const deflated = await makeDeflatedSingleEntryZip('project.xml', '<Project version="1.0"><Transport/></Project>');
  const z2 = openZip(deflated);
  assert.equal(await z2.readText('project.xml'), '<Project version="1.0"><Transport/></Project>');
});

test('xml parser decodes entities, comments, CDATA, and nested identical tags', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <!-- ignore me -->
    <Project version="1.0">
      <Track id="g1" name="Synths &amp; Leads">
        <Track id="t1" name="Pad &quot;One&quot;"/>
      </Track>
      <Note><![CDATA[<raw>&tag]]></Note>
    </Project>`;
  const doc = parseXml(xml);
  assert.equal(doc.tag, 'Project');
  const g1 = findChild(doc, 'Track');
  assert.equal(g1.attrs.name, 'Synths & Leads');
  const t1 = findChild(g1, 'Track');
  assert.equal(t1.attrs.name, 'Pad "One"');
  assert.equal(findChild(doc, 'Note').text, '<raw>&tag');
  assert.equal(decodeXmlEntities('&#65;&#x42;'), 'AB');
});

test('wav decoder supports 16-bit, 24-bit, and 32-bit float PCM plus resampling', () => {
  const w16 = decodeWav(makeWavBytes({ bitDepth: 16, sampleFn: (t) => Math.sin(2 * Math.PI * 440 * t) * 0.5 }));
  const w24 = decodeWav(makeWavBytes({ bitDepth: 24, sampleFn: (t) => Math.sin(2 * Math.PI * 440 * t) * 0.5 }));
  const w32f = decodeWav(makeWavBytes({ bitDepth: 32, isFloat: true, sampleFn: (t) => Math.sin(2 * Math.PI * 440 * t) * 0.5 }));

  for (const w of [w16, w24, w32f]) {
    assert.equal(w.sampleRate, 48000);
    assert.ok(Math.abs(w.duration - 1.0) < 0.001);
    assert.ok(Math.abs(w.readMonoSample(27) - Math.sin(2 * Math.PI * 440 * (27 / 48000)) * 0.5) < 0.002);
  }
  const rs = resampleMonoLinear(w16.toMonoFloat32(), 48000, 22050);
  assert.equal(rs.length, 22050);
});

test('analyzeMasterAudio separates low-frequency energy and produces valid frames', () => {
  // 60 Hz pulse during first 0.5s, 4000 Hz tone during second 0.5s
  const wav = makeWavBytes({
    sampleRate: 22050,
    sampleFn: (t) => (t < 0.5 ? Math.sin(2 * Math.PI * 60 * t) * 0.9 : Math.sin(2 * Math.PI * 4000 * t) * 0.9),
  });
  const analysis = analyzeMasterAudio(wav, { bpm: 120, fps: 60 });
  assert.equal(analysis.numBands, 16);
  assert.equal(analysis.frameCount, 60);
  assert.ok(analysis.frames[15].low > analysis.frames[15].high * 2, '60 Hz section should dominate low band');
  assert.ok(analysis.frames[45].high > analysis.frames[45].low * 2, '4000 Hz section should dominate high band');
});

test('parseDawProject + extractSignals + pack/unpack + SignalEngine wire shaping', async () => {
  const stemWav = makeWavBytes({
    sampleRate: 22050,
    sampleFn: (t) => (t >= 0.25 && t <= 0.75 ? Math.sin(2 * Math.PI * 220 * t) * 0.8 : 0),
  });
  const projectXml = `<?xml version="1.0" encoding="UTF-8"?>
  <Project version="1.0">
    <Application name="Bitwig Studio" version="6.2"/>
    <Transport>
      <Tempo value="120.0" unit="bpm"/>
      <TimeSignature numerator="4" denominator="4"/>
    </Transport>
    <Structure>
      <Track id="t_drums" name="Drum Kit" contentType="notes" color="#ff5500">
        <Channel audioChannels="2"><Pan value="0.5"/><Mute value="false"/></Channel>
      </Track>
      <Track id="t_group" name="Synths" contentType="tracks" color="#00ff88">
        <Track id="t_lead" name="Hero Lead" contentType="notes" color="#00e5ff">
          <Channel audioChannels="2">
            <Pan value="0.5"/><Mute value="false"/>
            <Devices>
              <Vst3Plugin deviceName="Legend HZ">
                <Parameters>
                  <RealParameter id="p_cutoff" name="Cutoff" min="0" max="1" value="0.5"/>
                </Parameters>
              </Vst3Plugin>
            </Devices>
          </Channel>
        </Track>
      </Track>
      <Track id="t_gtr" name="Guitar L" contentType="audio" color="#009d47">
        <Channel audioChannels="2"><Pan value="0.0"/><Mute value="false"/></Channel>
      </Track>
    </Structure>
    <Arrangement>
      <Lanes timeUnit="beats">
        <Lanes track="t_drums">
          <Clips>
            <Clip time="0.0" duration="8.0" playStart="0.0" loopStart="0.0" loopEnd="2.0" enable="true">
              <Notes>
                <Note time="0.0" duration="0.25" key="36" vel="0.9"/>
                <Note time="1.0" duration="0.25" key="38" vel="0.8"/>
              </Notes>
            </Clip>
          </Clips>
        </Lanes>
        <Lanes track="t_lead">
          <Clips>
            <Clip time="0.0" duration="4.0" playStart="0.0" enable="true">
              <Notes>
                <Note time="0.0" duration="2.0" key="60" vel="1.0"/>
              </Notes>
            </Clip>
          </Clips>
          <Points>
            <Target parameter="p_cutoff"/>
            <RealPoint time="0.0" value="0.0"/>
            <RealPoint time="4.0" value="1.0"/>
          </Points>
          <Points>
            <Target expression="channelController" channel="0" controller="1"/>
            <RealPoint time="0.0" value="0.2"/>
            <RealPoint time="2.0" value="0.8"/>
          </Points>
        </Lanes>
        <Lanes track="t_gtr">
          <Clips>
            <Clip time="0.0" duration="2.0" playStart="0.0" enable="true">
              <Clips>
                <Clip time="0.0" duration="2.0">
                  <Warps><Audio><File path="audio/gtr.wav"/></Audio></Warps>
                </Clip>
              </Clips>
            </Clip>
          </Clips>
        </Lanes>
      </Lanes>
      <Markers>
        <Marker time="0.0" name="Intro" color="#e5e500"/>
        <Marker time="4.0" name="Drop" color="#ff0044"/>
      </Markers>
    </Arrangement>
  </Project>`;

  const dawBytes = createZip([
    { name: 'project.xml', data: projectXml },
    { name: 'audio/gtr.wav', data: stemWav },
  ]);

  const parsed = await parseDawProject(dawBytes, { fps: 60, includeWaves: true });
  assert.equal(parsed.project.bpm, 120);
  assert.equal(parsed.markers.length, 2);
  assert.equal(parsed.markers[1].bar, 2);

  // Looped drum clip: 8 beats with loopLen=2 -> 4 kicks and 4 snares
  const drums = parsed.midiTracks.find((m) => m.trackId === 't_drums');
  assert.equal(drums.isPercussive, true);
  assert.equal(drums.keySplits.find((k) => k.key === 36).times.length, 4);
  assert.equal(drums.keySplits.find((k) => k.key === 38).times.length, 4);

  const extracted = await extractSignals({
    dawproject: dawBytes,
    masterWav: stemWav,
    extraStems: { vocals: stemWav },
    includeWaves: true,
    fps: 60,
  });

  // Pack & unpack binary round-trip
  const { manifest, binary } = extracted.pack();
  const unpacked = unpackBundle(manifest, binary, extracted.analysis);
  const engine = new SignalEngine(unpacked, {
    patch: {
      kick: 'track:t_drums:key:36',
      cutoff: { source: 'track:t_lead:param:p_cutoff', gate: 0.2, gain: 1.0 },
      cutoffInv: { source: 'track:t_lead:param:p_cutoff', invert: true },
      gtr: 'track:t_gtr:env',
    },
  });

  assert.ok(engine.getScalar('track:t_lead:param:p_cutoff', 1.0) > 0.45);
  assert.ok(Math.abs(engine.getScalar('track:t_lead:cc:1', 0.5) - 0.5) < 0.02);
  assert.equal(engine.getActiveNotes('track:t_lead:notes', 0.5).length, 1);
  assert.ok(engine.getScalar('track:t_gtr:env', 0.5) > 0.5);

  const wave = engine.getWave('stem:vocals:wave', 0.5);
  assert.equal(wave.length, 32);

  const patchOut = engine.samplePatch(1.0);
  assert.ok(patchOut.cutoff > 0.45);
  assert.ok(patchOut.cutoffInv < 0.55);

  // Shaper helpers
  assert.equal(shapeScalar(0.1, { gate: 0.3, gateSoftness: 0.1 }), 0);
  assert.equal(shapeScalar(0.5, { gain: 3, max: 1 }), 1);
  assert.equal(bakeEnvelope([0, 1, 1, 0], { attack: 0.5, release: 0.5 }).length, 4);

  // Extra stem features sanity check
  const f = extractStemFeatures(stemWav, { includeWave: true });
  assert.ok(f.wave instanceof Int8Array && f.stats.activeFrames > 10);
});
