// Stimmgerät-Engine: Mikrofon, Tonhöhenerkennung (McLeod-Pitch-Methode) und Referenzton.

export const TRANSPOSE = { F: 7, Bb: 2, C: 0 }; // Halbtöne: klingend → notiert

const NAMES = {
  de: {
    sharp: ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'Ais', 'H'],
    flat: ['C', 'Des', 'D', 'Es', 'E', 'F', 'Ges', 'G', 'As', 'A', 'B', 'H'],
  },
  en: {
    sharp: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
    flat: ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'],
  },
};

export function noteName(midi, lang = 'de', accidentals = 'flat') {
  const set = (NAMES[lang] || NAMES.de)[accidentals === 'sharp' ? 'sharp' : 'flat'];
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return { name: set[pc], octave };
}

export function freqToMidi(freq, a4) {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi, a4) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

// Naturtöne, die auf dem Horn von Natur aus zu tief sind (notiert in F, MIDI-Nummern).
// F-Seite offen: 5. NT = e', 7. NT = b', 10. NT = e''. B-Seite offen: 5. NT = a', 7. NT = es'', 10. NT = a''.
export const PARTIAL_HINTS = {
  64: [{ side: 'F', partial: 5, cents: 14 }],
  70: [{ side: 'F', partial: 7, cents: 31 }],
  76: [{ side: 'F', partial: 10, cents: 14 }],
  69: [{ side: 'Bb', partial: 5, cents: 14 }],
  75: [{ side: 'Bb', partial: 7, cents: 31 }],
  81: [{ side: 'Bb', partial: 10, cents: 14 }],
};

// --- Tonhöhenerkennung nach McLeod & Wyvill ("A smarter way to find pitch") ---
export function detectPitch(buf, sampleRate, minFreq = 40, maxFreq = 1100) {
  const N = buf.length;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(N - 2, Math.ceil(sampleRate / minFreq));
  const nsdf = new Float32Array(maxLag + 2);

  // m(tau) inkrementell berechnen
  let m = 0;
  for (let i = 0; i < N; i++) m += 2 * buf[i] * buf[i];
  for (let tau = 0; tau <= maxLag + 1; tau++) {
    if (tau > 0) m -= buf[tau - 1] * buf[tau - 1] + buf[N - tau] * buf[N - tau];
    let r = 0;
    const lim = N - tau;
    for (let i = 0; i < lim; i++) r += buf[i] * buf[i + tau];
    nsdf[tau] = m > 0 ? (2 * r) / m : 0;
  }

  // Schlüssel-Maxima zwischen positiven Nulldurchgängen suchen
  const peaks = [];
  let tau = 1;
  // erst aus dem anfänglichen positiven Bereich (um Verzögerung 0) heraus
  while (tau < maxLag && nsdf[tau] > 0) tau++;
  while (tau < maxLag) {
    while (tau < maxLag && nsdf[tau] <= 0) tau++;
    let best = -1, bestTau = -1;
    while (tau < maxLag && nsdf[tau] > 0) {
      if (nsdf[tau] > best) { best = nsdf[tau]; bestTau = tau; }
      tau++;
    }
    if (bestTau >= minLag) peaks.push(bestTau);
  }
  if (!peaks.length) return null;

  let highest = 0;
  for (const p of peaks) highest = Math.max(highest, nsdf[p]);
  const threshold = 0.88 * highest;
  const chosen = peaks.find((p) => nsdf[p] >= threshold);
  if (chosen === undefined) return null;

  // Parabolische Interpolation für Sub-Sample-Genauigkeit
  const a = nsdf[chosen - 1], b = nsdf[chosen], c = nsdf[chosen + 1];
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  const period = chosen + shift;
  const clarity = b;
  if (clarity < 0.75) return null;
  return { freq: sampleRate / period, clarity };
}

export class Tuner {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.running = false;
    this.raw = null;
    this.buf = null;
    this.drone = null;
    this.onReading = null; // ({freq, clarity, rms}) oder null bei Stille
    this._last = 0;
  }

  _ensureContext() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
    }
  }

  async start() {
    if (this.running) return;
    this._ensureContext();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.analyser.smoothingTimeConstant = 0;
    src.connect(this.analyser);
    this.source = src;
    this.raw = new Float32Array(this.analyser.fftSize);
    // Auf etwa 24 kHz heruntertakten: spart Rechenzeit, Horn liegt weit darunter.
    this.factor = this.ctx.sampleRate > 30000 ? 2 : 1;
    this.buf = new Float32Array(this.raw.length / this.factor);
    this.running = true;
    this._loop();
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this._raf);
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    this.source?.disconnect();
    this.source = null;
  }

  _loop = () => {
    if (!this.running) return;
    this._raf = requestAnimationFrame(this._loop);
    const now = performance.now();
    if (now - this._last < 40) return; // ca. 25 Messungen pro Sekunde
    this._last = now;

    this.analyser.getFloatTimeDomainData(this.raw);
    const f = this.factor;
    let sum = 0, mean = 0;
    for (let i = 0; i < this.buf.length; i++) {
      let v = 0;
      for (let k = 0; k < f; k++) v += this.raw[i * f + k];
      v /= f;
      this.buf[i] = v;
      mean += v;
    }
    mean /= this.buf.length;
    for (let i = 0; i < this.buf.length; i++) {
      this.buf[i] -= mean;
      sum += this.buf[i] * this.buf[i];
    }
    const rms = Math.sqrt(sum / this.buf.length);
    if (rms < (this.threshold ?? 0.01)) {
      this.onReading?.(null, rms);
      return;
    }
    const res = detectPitch(this.buf, this.ctx.sampleRate / f);
    this.onReading?.(res ? { ...res, rms } : null, rms);
  };

  // --- Referenzton (Dauerton) ---
  startDrone(freq, wave = 'sine', volume = 0.5) {
    this._ensureContext();
    this.ctx.resume();
    this.stopDrone(true);
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, ctx.currentTime);
    out.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * 0.5), ctx.currentTime + 0.15);
    out.connect(ctx.destination);
    const oscs = [];
    const add = (mult, g) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      const gg = ctx.createGain();
      gg.gain.value = g;
      o.connect(gg).connect(out);
      o.start();
      oscs.push(o);
    };
    if (wave === 'organ') {
      add(1, 0.6); add(2, 0.25); add(3, 0.12); add(4, 0.06);
    } else {
      add(1, 1);
    }
    this.drone = { out, oscs, freq };
  }

  setDroneVolume(volume) {
    if (!this.drone) return;
    this.drone.out.gain.setTargetAtTime(Math.max(0.0002, volume * 0.5), this.ctx.currentTime, 0.05);
  }

  stopDrone(immediate = false) {
    if (!this.drone) return;
    const { out, oscs } = this.drone;
    const t = this.ctx.currentTime;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(out.gain.value, t);
    out.gain.exponentialRampToValueAtTime(0.0001, t + (immediate ? 0.02 : 0.2));
    oscs.forEach((o) => o.stop(t + (immediate ? 0.03 : 0.25)));
    this.drone = null;
  }
}
