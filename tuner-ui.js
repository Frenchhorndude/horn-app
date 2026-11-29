// Oberfläche des Stimmgeräts
import { Tuner, TRANSPOSE, noteName, freqToMidi, midiToFreq, PARTIAL_HINTS } from './tuner.js';

const $ = (sel) => document.querySelector(sel);

const TUNER_DEFAULTS = {
  a4: 443,
  notation: 'F',
  accidentals: 'flat',
  tolerance: 5,
  smoothing: 'mid',
  noise: 20,          // 1..100, entspricht der Rauschschwelle
  hints: true,
  micGranted: false,
  drone: { pc: 0, oct: 4, wave: 'organ', vol: 50 },
};

const SMOOTH = {
  low: { median: 3, alpha: 0.55 },
  mid: { median: 5, alpha: 0.3 },
  high: { median: 9, alpha: 0.15 },
};

export function initTunerUI({ settings, persist, t, getLanguage, onActiveChange }) {
  settings.tuner = {
    ...TUNER_DEFAULTS,
    ...(settings.tuner || {}),
    drone: { ...TUNER_DEFAULTS.drone, ...((settings.tuner && settings.tuner.drone) || {}) },
  };
  const cfg = () => settings.tuner;

  const tuner = new Tuner();
  let visible = false;

  // Zustand der Anzeige
  let recent = [];          // letzte Roh-Werte (MIDI, unrunden)
  let smoothed = null;      // geglätteter MIDI-Wert
  let lockedNote = null;    // aktuell angezeigte Note (klingend, MIDI ganzzahlig)
  let lastSignal = 0;       // Zeitpunkt der letzten gültigen Messung
  const history = [];       // {t, cents|null}

  const noiseToThreshold = (n) => 0.002 * Math.pow(1.045, n); // 1 → ~0.002, 100 → ~0.16

  function applyThreshold() {
    tuner.threshold = noiseToThreshold(cfg().noise);
  }

  // ---------- Anzeige ----------
  function stateClass(cents) {
    const a = Math.abs(cents);
    if (a <= cfg().tolerance) return 'good';
    if (a <= 15) return 'near';
    return 'off';
  }

  function updateZone() {
    const tol = cfg().tolerance;
    const z = $('#tn-zone');
    z.style.left = `${50 - tol}%`;
    z.style.width = `${tol * 2}%`;
  }

  function updateHeader() {
    $('#tn-notation').textContent = t(`notation${cfg().notation}`);
    $('#tn-a4').textContent = `a′ = ${cfg().a4} Hz`;
  }

  function showIdle() {
    const note = $('#tn-note');
    note.classList.add('idle');
    $('#tn-marker').classList.remove('show');
    if (performance.now() - lastSignal > 2000) {
      $('#tn-name').textContent = '–';
      $('#tn-oct').textContent = '';
      $('#tn-cents').textContent = '±0';
      $('#tn-freq').textContent = '–';
      $('#tn-hint').hidden = true;
      note.classList.remove('good', 'near', 'off');
      lockedNote = null;
      smoothed = null;
      recent = [];
    }
  }

  function render(freq, midiValue) {
    const nearest = lockedNote;
    const cents = Math.max(-50, Math.min(50, (midiValue - nearest) * 100));
    const written = nearest + TRANSPOSE[cfg().notation];
    const { name, octave } = noteName(written, getLanguage(), cfg().accidentals);
    const cls = stateClass(cents);

    const note = $('#tn-note');
    note.classList.remove('idle', 'good', 'near', 'off');
    note.classList.add(cls);
    $('#tn-name').textContent = name;
    $('#tn-oct').textContent = octave;

    const marker = $('#tn-marker');
    marker.classList.remove('good', 'near', 'off');
    marker.classList.add('show', cls);
    marker.style.left = `${50 + cents}%`;

    const rc = Math.round(cents);
    $('#tn-cents').textContent = rc > 0 ? `+${rc}` : rc < 0 ? `−${Math.abs(rc)}` : '±0';
    $('#tn-freq').textContent = freq.toFixed(1);

    // Naturton-Hinweis (immer anhand der Notation in F bestimmt)
    const hintEl = $('#tn-hint');
    const inF = nearest + TRANSPOSE.F;
    const hint = cfg().hints && PARTIAL_HINTS[inF];
    if (hint) {
      const h = hint[0];
      hintEl.textContent = t('hintTemplate')
        .replace('{side}', t(h.side === 'F' ? 'sideF' : 'sideBb'))
        .replace('{partial}', h.partial)
        .replace('{cents}', h.cents);
      hintEl.hidden = false;
    } else {
      hintEl.hidden = true;
    }
    return cents;
  }

  function median(arr) {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  tuner.onReading = (res) => {
    const now = performance.now();
    if (!res) {
      showIdle();
      pushHistory(now, null);
      return;
    }
    const raw = freqToMidi(res.freq, cfg().a4);
    const sm = SMOOTH[cfg().smoothing] || SMOOTH.mid;

    // Sprung zu einem neuen Ton: Glättung zurücksetzen, damit nichts "hinterherrutscht"
    if (smoothed !== null && Math.abs(raw - smoothed) > 0.5) {
      recent = [];
      smoothed = null;
    }
    recent.push(raw);
    if (recent.length > sm.median) recent.shift();
    const med = median(recent);
    smoothed = smoothed === null ? med : smoothed + sm.alpha * (med - smoothed);

    // Note mit Hysterese festhalten
    if (lockedNote === null || Math.abs(smoothed - lockedNote) > 0.6) {
      lockedNote = Math.round(smoothed);
    }
    lastSignal = now;
    const freq = midiToFreq(smoothed, cfg().a4);
    const cents = render(freq, smoothed);
    pushHistory(now, cents);
  };

  // ---------- Intonationsverlauf ----------
  const canvas = $('#tn-history');
  function pushHistory(now, cents) {
    history.push({ t: now, c: cents });
    while (history.length && now - history[0].t > 10000) history.shift();
    drawHistory(now);
  }

  function drawHistory(now) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w) return;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const css = getComputedStyle(document.documentElement);
    const okColor = css.getPropertyValue('--ok').trim() || '#3fb67a';
    const muted = css.getPropertyValue('--muted').trim() || '#999';
    const accent = css.getPropertyValue('--accent').trim() || '#e0a63a';
    const y = (c) => h / 2 - (c / 50) * (h / 2 - 4);
    const tol = cfg().tolerance;

    g.globalAlpha = 0.18;
    g.fillStyle = okColor;
    g.fillRect(0, y(tol), w, y(-tol) - y(tol));
    g.globalAlpha = 0.5;
    g.strokeStyle = muted;
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
    g.globalAlpha = 1;

    g.strokeStyle = accent;
    g.lineWidth = 2.5;
    g.lineJoin = 'round';
    g.beginPath();
    let pen = false;
    for (const p of history) {
      const x = w - ((now - p.t) / 10000) * w;
      if (p.c === null) { pen = false; continue; }
      if (!pen) { g.moveTo(x, y(p.c)); pen = true; } else g.lineTo(x, y(p.c));
    }
    g.stroke();
  }

  // ---------- Mikrofon ----------
  function showError(key) {
    const el = $('#tuner-error');
    el.textContent = t(key);
    el.hidden = false;
  }

  function updateToggle() {
    const btn = $('#btn-tuner-toggle');
    btn.textContent = tuner.running ? t('tunerStop') : t('tunerStart');
    btn.classList.toggle('running', tuner.running);
    $('#tuner-mic-hint').hidden = tuner.running;
  }

  async function startMic() {
    if (tuner.running) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      showError('micInsecure');
      return;
    }
    try {
      applyThreshold();
      await tuner.start();
      cfg().micGranted = true;
      persist();
      $('#tuner-error').hidden = true;
      updateToggle();
      onActiveChange?.(true);
    } catch (err) {
      cfg().micGranted = false;
      persist();
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) showError('micDenied');
      else if (err && err.name === 'NotFoundError') showError('micMissing');
      else showError('micError');
    }
  }

  function stopMic() {
    tuner.stop();
    lastSignal = 0;
    showIdle();
    updateToggle();
    onActiveChange?.(false);
  }

  $('#btn-tuner-toggle').addEventListener('click', () => (tuner.running ? stopMic() : startMic()));

  // App im Hintergrund: Mikrofon aus. Beim Zurückkommen startet es nicht von selbst.
  document.addEventListener('visibilitychange', () => {
    if (visible && document.hidden && tuner.running) stopMic();
  });

  // ---------- Referenzton ----------
  function fillDroneNotes() {
    const sel = $('#dr-note');
    const keep = cfg().drone.pc;
    sel.innerHTML = '';
    for (let pc = 0; pc < 12; pc++) {
      const o = document.createElement('option');
      o.value = pc;
      o.textContent = noteName(60 + pc, getLanguage(), cfg().accidentals).name;
      sel.appendChild(o);
    }
    sel.value = keep;
  }

  function droneMidiSounding() {
    const d = cfg().drone;
    const written = (Number(d.oct) + 1) * 12 + Number(d.pc);
    return written - TRANSPOSE[cfg().notation];
  }

  function updateDroneInfo() {
    const midi = droneMidiSounding();
    const f = midiToFreq(midi, cfg().a4);
    const n = noteName(midi, getLanguage(), cfg().accidentals);
    $('#dr-info').textContent = cfg().notation === 'C'
      ? `${f.toFixed(1)} Hz`
      : `${t('droneInfo')} ${n.name}${n.octave} (${f.toFixed(1)} Hz)`;
    $('#btn-drone').textContent = tuner.drone ? t('droneStop') : t('dronePlay');
  }

  function restartDroneIfPlaying() {
    if (tuner.drone) tuner.startDrone(midiToFreq(droneMidiSounding(), cfg().a4), cfg().drone.wave, cfg().drone.vol / 100);
    updateDroneInfo();
  }

  $('#btn-drone').addEventListener('click', () => {
    if (tuner.drone) tuner.stopDrone();
    else tuner.startDrone(midiToFreq(droneMidiSounding(), cfg().a4), cfg().drone.wave, cfg().drone.vol / 100);
    updateDroneInfo();
  });
  $('#dr-note').addEventListener('change', (e) => { cfg().drone.pc = Number(e.target.value); persist(); restartDroneIfPlaying(); });
  $('#dr-oct').addEventListener('change', (e) => { cfg().drone.oct = Number(e.target.value); persist(); restartDroneIfPlaying(); });
  $('#dr-wave').addEventListener('change', (e) => { cfg().drone.wave = e.target.value; persist(); restartDroneIfPlaying(); });
  $('#dr-vol').addEventListener('input', (e) => { cfg().drone.vol = Number(e.target.value); persist(); tuner.setDroneVolume(cfg().drone.vol / 100); });

  // ---------- Einstellungen ----------
  function setA4(v) {
    let n = Math.round(Number(v));
    if (!Number.isFinite(n)) n = cfg().a4;
    n = Math.min(466, Math.max(415, n));
    cfg().a4 = n;
    $('#a4').value = n;
    persist();
    updateHeader();
    restartDroneIfPlaying();
  }
  $('#a4').addEventListener('change', (e) => setA4(e.target.value));
  $('#a4-minus').addEventListener('click', () => setA4(cfg().a4 - 1));
  $('#a4-plus').addEventListener('click', () => setA4(cfg().a4 + 1));
  $('#tn-set-notation').addEventListener('change', (e) => { cfg().notation = e.target.value; persist(); updateHeader(); restartDroneIfPlaying(); });
  $('#tn-set-acc').addEventListener('change', (e) => { cfg().accidentals = e.target.value; persist(); fillDroneNotes(); updateDroneInfo(); });
  $('#tn-set-tol').addEventListener('change', (e) => { cfg().tolerance = Number(e.target.value); persist(); updateZone(); });
  $('#tn-set-smooth').addEventListener('change', (e) => { cfg().smoothing = e.target.value; persist(); });
  $('#tn-set-noise').addEventListener('input', (e) => { cfg().noise = Number(e.target.value); persist(); applyThreshold(); });
  $('#tn-set-hints').addEventListener('change', (e) => { cfg().hints = e.target.checked; persist(); });

  function syncControls() {
    const c = cfg();
    $('#a4').value = c.a4;
    $('#tn-set-notation').value = c.notation;
    $('#tn-set-acc').value = c.accidentals;
    $('#tn-set-tol').value = String(c.tolerance);
    $('#tn-set-smooth').value = c.smoothing;
    $('#tn-set-noise').value = c.noise;
    $('#tn-set-hints').checked = c.hints;
    $('#dr-oct').value = String(c.drone.oct);
    $('#dr-wave').value = c.drone.wave;
    $('#dr-vol').value = c.drone.vol;
    fillDroneNotes();
    updateZone();
    updateHeader();
    updateDroneInfo();
  }
  syncControls();

  return {
    show() {
      visible = true;
      updateToggle();
    },
    hide() {
      visible = false;
      stopMic();
      tuner.stopDrone();
      updateDroneInfo();
    },
    refreshLanguage() {
      syncControls();
      updateToggle();
    },
    reload() {
      settings.tuner = { ...TUNER_DEFAULTS, ...(settings.tuner || {}) };
      syncControls();
    },
    isActive: () => tuner.running,
  };
}
