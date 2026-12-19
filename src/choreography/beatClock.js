import { clamp01, windowEnvelope } from '../math/easing.js';

/**
 * Musical timeline clock converting between seconds, 1-indexed bars, beats, 16ths, and sections.
 */
export class BeatClock {
  constructor({ bpm = 120, beatsPerBar = 4, sections = [] } = {}) {
    this.bpm = bpm;
    this.beatsPerBar = beatsPerBar;
    this.beatSec = 60 / bpm;
    this.barSec = this.beatSec * beatsPerBar;
    this.sixteenthSec = this.beatSec / 4;
    this.sections = [...sections].sort((a, b) => a.startBar - b.startBar);
  }

  barToSec(bar) {
    return (bar - 1) * this.barSec;
  }

  secToBar(t) {
    return t / this.barSec + 1;
  }

  getSectionAtBar(bar) {
    if (this.sections.length === 0) {
      return { name: 'Main', startBar: 1, index: 0 };
    }
    let idx = 0;
    for (let i = 1; i < this.sections.length; i++) {
      if (bar >= this.sections[i].startBar) idx = i;
    }
    const sec = this.sections[idx];
    return { name: sec.name, startBar: sec.startBar, index: idx };
  }

  getTimeInfo(t) {
    const safeT = Math.max(0, t);
    const barZero = safeT / this.barSec;
    const barFloat = barZero + 1;
    const bar = Math.floor(barZero) + 1;
    const timeInBar = safeT - (bar - 1) * this.barSec;
    const barProgress = clamp01(timeInBar / this.barSec);

    const beatZero = timeInBar / this.beatSec;
    const beatInBar = Math.min(this.beatsPerBar, Math.floor(beatZero) + 1);
    const beatProgress = clamp01(beatZero - Math.floor(beatZero));

    const sixteenthFloat = safeT / this.sixteenthSec;
    const sixteenth = Math.floor(sixteenthFloat);
    const sixteenthFrac = sixteenthFloat - sixteenth;

    const active = this.getSectionAtBar(bar);

    return {
      t: safeT,
      bar,
      barFloat,
      beatInBar,
      beatProgress,
      barProgress,
      sixteenth,
      sixteenthFrac,
      section: active.name,
      sectionIndex: active.index,
      sectionBarOffset: barFloat - active.startBar,
    };
  }

  barProgress(barFloat, startBar, lengthBars) {
    if (lengthBars <= 0) return barFloat >= startBar ? 1 : 0;
    return clamp01((barFloat - startBar) / lengthBars);
  }

  barWindow(barFloat, startBar, endBar, fadeInBars = 1, fadeOutBars = 1) {
    return windowEnvelope(barFloat, startBar, endBar, fadeInBars, fadeOutBars);
  }
}
