// Metronom-Engine
// Alle Klänge werden mit der Web Audio API im Voraus auf die Audio-Uhr geplant
// (Lookahead-Scheduling). Dadurch bleibt der Takt exakt, auch wenn die Oberfläche ruckelt.

// Akzentstufen pro Schlag
export const LEVEL = { MUTE: 0, SOFT: 1, NORMAL: 2, ACCENT: 3 };

// Unterteilungen: Anzahl Impulse pro Schlag
export const SUBDIVISIONS = {
  none: 1,
  eighth: 2,
  triplet: 3,
  sixteenth: 4,
  swing: 2,
};

// Taktarten mit Standard-Betonungen (Index = Schlag, Wert = Akzentstufe)
const A = LEVEL.ACCENT, N = LEVEL.NORMAL;
export const METERS = [
  { id: '1/4', label: '1/4', denom: 4, accents: [A] },
  { id: '2/4', label: '2/4', denom: 4, accents: [A, N] },
  { id: '3/4', label: '3/4', denom: 4, accents: [A, N, N] },
  { id: '4/4', label: '4/4', denom: 4, accents: [A, N, N, N] },
  { id: '5/4', label: '5/4', denom: 4, accents: [A, N, N, N, N] },
  { id: '6/4', label: '6/4', denom: 4, accents: [A, N, N, N, N, N] },
  { id: '7/4', label: '7/4', denom: 4, accents: Array(7).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '8/4', label: '8/4', denom: 4, accents: Array(8).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '9/4', label: '9/4', denom: 4, accents: Array(9).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '10/4', label: '10/4', denom: 4, accents: Array(10).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '11/4', label: '11/4', denom: 4, accents: Array(11).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '12/4', label: '12/4', denom: 4, accents: Array(12).fill(N).map((v, i) => (i === 0 ? A : v)) },
  { id: '3/8', label: '3/8', denom: 8, accents: [A, N, N] },
  { id: '5/8a', label: '5/8 (2+3)', denom: 8, accents: [A, N, A, N, N] },
  { id: '5/8b', label: '5/8 (3+2)', denom: 8, accents: [A, N, N, A, N] },
  { id: '6/8', label: '6/8', denom: 8, accents: [A, N, N, A, N, N] },
  { id: '7/8a', label: '7/8 (2+2+3)', denom: 8, accents: [A, N, A, N, A, N, N] },
  { id: '7/8b', label: '7/8 (3+2+2)', denom: 8, accents: [A, N, N, A, N, A, N] },
  { id: '9/8', label: '9/8', denom: 8, accents: [A, N, N, A, N, N, A, N, N] },
  { id: '12/8', label: '12/8', denom: 8, accents: [A, N, N, A, N, N, A, N, N, A, N, N] },
];

// In /8-Takten zählt jede Achtel als Schlag; die Gruppenanfänge sind betont.

export const MIN_BPM = 20;
export const MAX_BPM = 300;

export function clampBpm(v) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 100;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, n));
}

export function tempoName(bpm) {
  if (bpm < 40) return 'Grave';
  if (bpm < 60) return 'Largo';
  if (bpm < 66) return 'Larghetto';
  if (bpm < 76) return 'Adagio';
  if (bpm < 108) return 'Andante';
  if (bpm < 120) return 'Moderato';
  if (bpm < 156) return 'Allegro';
  if (bpm < 176) return 'Vivace';
  if (bpm < 200) return 'Presto';
  return 'Prestissimo';
}

// Kleiner Worker als Taktgeber für den Scheduler.
// Worker-Timer werden vom Browser weniger stark gedrosselt als normale Timer.
function createTicker(intervalMs) {
  const src = `let id=null;onmessage=e=>{if(e.data==='start'){clearInterval(id);id=setInterval(()=>postMessage('tick'),${intervalMs});}else if(e.data==='stop'){clearInterval(id);id=null;}};`;
  const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
  const worker = new Worker(url);
  URL.revokeObjectURL(url);
  return worker;
}

export class Metronome {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.running = false;
    this.config = {
      bpm: 100,
      meterId: '4/4',
      accents: [A, N, N, N],
      subdivision: 'none',
      sound: 'click',
      volume: 0.8,
      subVolume: 0.5,
      countIn: false,
      trainer: { enabled: false, from: 60, to: 100, step: 4, every: 4 },
      gap: { enabled: false, play: 2, mute: 2 },
    };
    this.queue = []; // geplante Schläge für die Anzeige
    this.onTempoChange = null; // Callback, wenn der Tempo-Trainer das Tempo ändert
    this.ticker = createTicker(25);
    this.ticker.onmessage = () => this._schedule();
    this._suspendTimer = null;
  }

  _ensureContext() {
    if (this.ctx) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -6;
    comp.knee.value = 6;
    comp.ratio.value = 4;
    comp.connect(this.ctx.destination);
    this.master = this.ctx.createGain();
    this.master.gain.value = this.config.volume;
    this.master.connect(comp);
  }

  setVolume(v) {
    this.config.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.01);
  }

  async start() {
    this._ensureContext();
    clearTimeout(this._suspendTimer);
    if (this.ctx.state !== 'running') await this.ctx.resume();
    const c = this.config;
    if (c.trainer.enabled) {
      c.bpm = clampBpm(c.trainer.from);
      this.onTempoChange?.(c.bpm);
    }
    this.beat = 0;
    this.pulse = 0;
    this.bar = 0; // gezählte Takte (ohne Einzähler)
    this.countInActive = c.countIn;
    this.mutedBar = false;
    this.queue = [];
    this.startTime = this.ctx.currentTime + 0.08;
    this.nextTime = this.startTime;
    this.running = true;
    this.ticker.postMessage('start');
    this._schedule();
  }

  stop() {
    this.running = false;
    this.ticker.postMessage('stop');
    this.queue = [];
    // Audio nach kurzer Pause schlafen legen (Akku sparen)
    clearTimeout(this._suspendTimer);
    this._suspendTimer = setTimeout(() => {
      if (!this.running && this.ctx && this.ctx.state === 'running') this.ctx.suspend();
    }, 1500);
  }

  elapsed() {
    if (!this.running || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - this.startTime);
  }

  now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  _pulsesPerBeat() {
    return SUBDIVISIONS[this.config.subdivision] || 1;
  }

  _schedule() {
    if (!this.running) return;
    // Im Hintergrund weiter vorausplanen, weil der Browser Timer dort drosselt.
    const ahead = document.hidden ? 1.2 : 0.12;
    const until = this.ctx.currentTime + ahead;
    while (this.nextTime < until) {
      this._playPulse(this.nextTime);
      this._advance();
    }
  }

  _playPulse(time) {
    const c = this.config;
    const isMain = this.pulse === 0;
    const beats = c.accents.length;
    const beat = Math.min(this.beat, beats - 1);

    let level = null;
    let kind = c.sound;
    let isSub = false;

    if (this.countInActive) {
      if (isMain) {
        level = beat === 0 ? LEVEL.ACCENT : LEVEL.NORMAL;
        kind = 'countin';
      }
    } else if (!this.mutedBar) {
      if (isMain) {
        level = c.accents[beat];
      } else {
        level = LEVEL.NORMAL;
        isSub = true;
      }
    }

    if (level && level > 0) {
      this._voice(kind, level, time, isSub, isMain && beat === 0);
    }

    if (isMain) {
      this.queue.push({
        time,
        beat,
        countIn: this.countInActive,
        muted: this.mutedBar,
        bar: this.bar,
      });
    }
  }

  _advance() {
    const c = this.config;
    const beatDur = 60 / c.bpm;
    const n = this._pulsesPerBeat();
    let dur;
    if (c.subdivision === 'swing') {
      dur = this.pulse === 0 ? beatDur * (2 / 3) : beatDur * (1 / 3);
    } else {
      dur = beatDur / n;
    }
    this.nextTime += dur;
    this.pulse += 1;
    if (this.pulse >= n) {
      this.pulse = 0;
      this.beat += 1;
      if (this.beat >= c.accents.length) {
        this.beat = 0;
        this._barEnded();
      }
    }
  }

  _barEnded() {
    const c = this.config;
    if (this.countInActive) {
      this.countInActive = false;
      return;
    }
    this.bar += 1;

    // Tempo-Trainer
    const tr = c.trainer;
    if (tr.enabled && tr.every > 0 && this.bar % tr.every === 0 && c.bpm !== tr.to) {
      const dir = tr.to > c.bpm ? 1 : -1;
      const next = c.bpm + dir * Math.max(1, tr.step);
      c.bpm = clampBpm(dir > 0 ? Math.min(next, tr.to) : Math.max(next, tr.to));
      this.onTempoChange?.(c.bpm);
    }

    // Stumme Takte
    const g = c.gap;
    if (g.enabled && g.play > 0 && g.mute > 0) {
      const pos = this.bar % (g.play + g.mute);
      this.mutedBar = pos >= g.play;
    } else {
      this.mutedBar = false;
    }
  }

  // Erzeugt einen einzelnen Klang zum Zeitpunkt `time`.
  _voice(kind, level, time, isSub, isOne) {
    const ctx = this.ctx;
    const c = this.config;
    let gain = level === LEVEL.ACCENT ? 1 : level === LEVEL.NORMAL ? 0.65 : 0.3;
    if (isSub) gain = 0.55 * c.subVolume;
    if (gain <= 0) return;

    const out = ctx.createGain();
    out.connect(this.master);

    const high = level === LEVEL.ACCENT && !isSub;
    // Tonhöhen-Faktor: Eins am höchsten, weitere Betonungen etwas tiefer, Unterteilung am tiefsten
    const pf = isSub ? 0.78 : high && isOne ? 1.45 : high ? 1.22 : 1;
    const env = (g, attack, decay) => {
      out.gain.setValueAtTime(0.0001, time);
      out.gain.exponentialRampToValueAtTime(g, time + attack);
      out.gain.exponentialRampToValueAtTime(0.0001, time + attack + decay);
    };

    const osc = (type, freq, endFreq) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(freq, time);
      if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, time + 0.05);
      o.connect(out);
      o.start(time);
      o.stop(time + 0.4);
      return o;
    };

    switch (kind) {
      case 'wood': {
        const f = 900 * pf;
        osc('sine', f, f * 0.85);
        osc('triangle', f * 2.7);
        env(gain * 0.9, 0.001, 0.06);
        break;
      }
      case 'beep': {
        const f = 880 * pf;
        osc('sine', f);
        out.gain.setValueAtTime(0.0001, time);
        out.gain.exponentialRampToValueAtTime(gain * 0.8, time + 0.004);
        out.gain.setValueAtTime(gain * 0.8, time + 0.05);
        out.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);
        break;
      }
      case 'cowbell': {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 800 * pf;
        bp.Q.value = 2;
        bp.connect(out);
        const base = pf;
        [540 * base, 800 * base].forEach((f) => {
          const o = ctx.createOscillator();
          o.type = 'square';
          o.frequency.value = f;
          o.connect(bp);
          o.start(time);
          o.stop(time + 0.4);
        });
        env(gain * 0.9, 0.002, 0.25);
        break;
      }
      case 'countin': {
        const f = isOne ? 1000 : 750;
        osc('square', f);
        out.gain.setValueAtTime(0.0001, time);
        out.gain.exponentialRampToValueAtTime(gain * 0.35, time + 0.003);
        out.gain.setValueAtTime(gain * 0.35, time + 0.06);
        out.gain.exponentialRampToValueAtTime(0.0001, time + 0.1);
        break;
      }
      case 'click':
      default: {
        const f = 1800 * pf;
        osc('square', f);
        osc('sine', f / 2);
        env(gain * 0.6, 0.0008, 0.025);
        break;
      }
    }
  }
}
