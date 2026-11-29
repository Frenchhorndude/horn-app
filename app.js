import { t, setLanguage, getLanguage, applyTranslations, detectLanguage } from './i18n.js';
import { Metronome, METERS, LEVEL, clampBpm, tempoName } from './metronome.js';
import { initTunerUI } from './tuner-ui.js';
import { initChatUI } from './chat-ui.js';
import { CLAUDE_MODELS, GEMINI_DEFAULT_MODEL, listGeminiModels } from './chat.js';

const APP_VERSION = '0.4.1';
const STORE_KEY = 'hornapp.settings.v1';
const PRESET_KEY = 'hornapp.presets.v1';

const $ = (sel) => document.querySelector(sel);

// ---------- Speicher ----------
function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* voll oder gesperrt */ }
}

const defaults = {
  lang: detectLanguage(),
  theme: 'system',
  flash: false,
  view: 'metronome',
  timerStopMin: 0,
  metronome: null,
};
const settings = { ...defaults, ...loadJson(STORE_KEY, {}) };
let presets = loadJson(PRESET_KEY, []);

const metro = new Metronome();
if (settings.metronome) {
  Object.assign(metro.config, settings.metronome);
  metro.config.trainer = { ...metro.config.trainer, ...(settings.metronome.trainer || {}) };
  metro.config.gap = { ...metro.config.gap, ...(settings.metronome.gap || {}) };
}

function persist() {
  settings.metronome = JSON.parse(JSON.stringify(metro.config));
  saveJson(STORE_KEY, settings);
}

const tunerUI = initTunerUI({ settings, persist, t, getLanguage, onActiveChange: () => updateWakeLock() });
const chatUI = initChatUI({ settings, persist, t, getLanguage, openSettings, setMetronomeBpm });

function setMetronomeBpm(bpm) {
  showView('metronome');
  setBpm(bpm);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Allgemein ----------
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 2600);
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  const dark = settings.theme === 'dark' ||
    (settings.theme === 'system' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#1b2129' : '#ffffff';
}

function applyLanguage() {
  setLanguage(settings.lang);
  applyTranslations();
  document.title = t('appTitle');
  updateStartButton();
  renderPresets();
  updateStatus();
  tunerUI.refreshLanguage();
  chatUI.refresh();
  fillModelSelects();
}

// ---------- Navigation ----------
function showView(name) {
  if (name !== 'tuner') tunerUI.hide();
  settings.view = name;
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${name}`; });
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  persist();
  if (name === 'tuner') tunerUI.show();
}
document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- Metronom: Anzeige ----------
const beatsEl = $('#beats');

function currentMeter() {
  return METERS.find((m) => m.id === metro.config.meterId) || METERS[3];
}

function renderBeats() {
  const acc = metro.config.accents;
  beatsEl.innerHTML = '';
  beatsEl.classList.toggle('small', acc.length > 6);
  acc.forEach((level, i) => {
    const b = document.createElement('button');
    b.className = 'beat';
    b.dataset.level = level;
    b.dataset.index = i;
    b.setAttribute('aria-label', `${i + 1}`);
    b.innerHTML = '<span class="dot"></span>';
    b.addEventListener('click', () => {
      // betont → normal → leise → stumm → betont
      const order = [LEVEL.ACCENT, LEVEL.NORMAL, LEVEL.SOFT, LEVEL.MUTE];
      const next = order[(order.indexOf(metro.config.accents[i]) + 1) % order.length];
      metro.config.accents[i] = next;
      b.dataset.level = next;
      persist();
    });
    beatsEl.appendChild(b);
  });
}

function setBpm(v, { fromTrainer = false } = {}) {
  const bpm = clampBpm(v);
  metro.config.bpm = bpm;
  $('#bpm-input').value = bpm;
  $('#bpm-slider').value = bpm;
  $('#tempo-name').textContent = tempoName(bpm);
  if (!fromTrainer) persist();
}

metro.onTempoChange = (bpm) => setBpm(bpm, { fromTrainer: true });

function updateNoteSymbol() {
  $('#note-symbol').textContent = currentMeter().denom === 8 ? '♪' : '♩';
}

function updateStartButton() {
  const btn = $('#btn-start');
  btn.textContent = metro.running ? t('stop') : t('start');
  btn.classList.toggle('running', metro.running);
}

function formatTime(sec) {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

let lastVisual = null;
function updateStatus() {
  const el = $('#status-text');
  if (!metro.running) { el.textContent = ''; return; }
  if (lastVisual?.countIn) el.textContent = t('countingIn');
  else if (lastVisual?.muted) el.textContent = t('muted');
  else if (metro.config.trainer.enabled) el.textContent = `${t('trainer')}: ${metro.config.bpm} → ${metro.config.trainer.to}`;
  else el.textContent = '';
}

// Animationsschleife: zeigt geplante Schläge genau dann an, wenn sie erklingen.
function frame() {
  if (metro.running) {
    const now = metro.now();
    let ev = null;
    while (metro.queue.length && metro.queue[0].time <= now) ev = metro.queue.shift();
    if (ev) {
      lastVisual = ev;
      beatsEl.querySelectorAll('.beat').forEach((b) => b.classList.toggle('now', Number(b.dataset.index) === ev.beat));
      if (settings.flash && ev.beat === 0 && !ev.muted && !ev.countIn) {
        const f = $('#flash');
        f.classList.remove('on');
        void f.offsetWidth;
        f.classList.add('on');
      }
      updateStatus();
    }
    const el = metro.elapsed();
    $('#timer').textContent = formatTime(el);
    const stopMin = Number(settings.timerStopMin) || 0;
    if (stopMin > 0 && el >= stopMin * 60) {
      stopMetronome();
      toast(t('timerDone'));
    }
  }
  requestAnimationFrame(frame);
}

// ---------- Bildschirm wach halten ----------
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch { /* nicht verfügbar */ }
}
function releaseWakeLock() {
  wakeLock?.release().catch(() => {});
  wakeLock = null;
}
function updateWakeLock() {
  if (metro.running || tunerUI.isActive()) requestWakeLock();
  else releaseWakeLock();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') updateWakeLock();
});

// ---------- Start / Stopp ----------
async function startMetronome() {
  await metro.start();
  lastVisual = null;
  updateStartButton();
  updateWakeLock();
}
function stopMetronome() {
  metro.stop();
  beatsEl.querySelectorAll('.beat').forEach((b) => b.classList.remove('now'));
  lastVisual = null;
  updateStartButton();
  updateStatus();
  updateWakeLock();
}

$('#btn-start').addEventListener('click', () => (metro.running ? stopMetronome() : startMetronome()));

// ---------- Info-Hinweise (ⓘ) ----------
const infoButtons = [...document.querySelectorAll('.info-btn[data-target]')];
function setInfo(btn, open) {
  const pop = document.getElementById(btn.dataset.target);
  pop.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
}
infoButtons.forEach((btn) => btn.addEventListener('click', (e) => {
  e.preventDefault(); // im Aufklapp-Titel: nicht auf-/zuklappen
  e.stopPropagation();
  const pop = document.getElementById(btn.dataset.target);
  const open = pop.hidden;
  infoButtons.forEach((b) => b !== btn && setInfo(b, false));
  const details = btn.closest('details');
  if (open && details && !details.open) details.open = true;
  setInfo(btn, open);
}));
document.addEventListener('click', (e) => {
  infoButtons.forEach((btn) => {
    const pop = document.getElementById(btn.dataset.target);
    if (!pop.hidden && !pop.contains(e.target)) setInfo(btn, false);
  });
});

// ---------- Tempo-Bedienung ----------
document.querySelectorAll('.step').forEach((b) =>
  b.addEventListener('click', () => setBpm(metro.config.bpm + Number(b.dataset.delta))));
$('#bpm-slider').addEventListener('input', (e) => setBpm(e.target.value));
$('#bpm-input').addEventListener('change', (e) => setBpm(e.target.value));
$('#bpm-input').addEventListener('focus', (e) => e.target.select());
$('#bpm-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });

// Tap-Tempo: Mittelwert der letzten Abstände, Neustart nach 2 s Pause
let taps = [];
$('#btn-tap').addEventListener('pointerdown', () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length > 6) taps.shift();
  if (taps.length >= 2) {
    const gaps = taps.slice(1).map((v, i) => v - taps[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    setBpm(60000 / avg);
  }
});

// ---------- Taktart, Unterteilung, Klang, Lautstärke ----------
const selMeter = $('#sel-meter');
METERS.forEach((m) => {
  const o = document.createElement('option');
  o.value = m.id;
  o.textContent = m.label;
  selMeter.appendChild(o);
});
selMeter.addEventListener('change', () => {
  const m = METERS.find((x) => x.id === selMeter.value);
  metro.config.meterId = m.id;
  metro.config.accents = [...m.accents];
  if (metro.beat >= m.accents.length) metro.beat = 0;
  renderBeats();
  updateNoteSymbol();
  persist();
});
$('#sel-sub').addEventListener('change', (e) => {
  metro.config.subdivision = e.target.value;
  metro.pulse = 0;
  persist();
});
$('#sel-sound').addEventListener('change', (e) => { metro.config.sound = e.target.value; persist(); });
$('#rng-volume').addEventListener('input', (e) => { metro.setVolume(e.target.value / 100); persist(); });
$('#rng-subvolume').addEventListener('input', (e) => { metro.config.subVolume = e.target.value / 100; persist(); });

// ---------- Übe-Funktionen ----------
function bindNumber(id, getter, setter, min, max) {
  const el = $(id);
  el.value = getter();
  el.addEventListener('change', () => {
    let v = Math.round(Number(el.value));
    if (!Number.isFinite(v)) v = getter();
    v = Math.min(max, Math.max(min, v));
    el.value = v;
    setter(v);
    persist();
  });
}
const tr = () => metro.config.trainer;
const gp = () => metro.config.gap;
$('#chk-trainer').addEventListener('change', (e) => { tr().enabled = e.target.checked; persist(); updateStatus(); });
bindNumber('#tr-from', () => tr().from, (v) => { tr().from = v; }, 20, 300);
bindNumber('#tr-to', () => tr().to, (v) => { tr().to = v; }, 20, 300);
bindNumber('#tr-step', () => tr().step, (v) => { tr().step = v; }, 1, 50);
bindNumber('#tr-every', () => tr().every, (v) => { tr().every = v; }, 1, 64);
$('#chk-gap').addEventListener('change', (e) => { gp().enabled = e.target.checked; persist(); });
bindNumber('#gap-play', () => gp().play, (v) => { gp().play = v; }, 1, 32);
bindNumber('#gap-mute', () => gp().mute, (v) => { gp().mute = v; }, 1, 32);
$('#chk-countin').addEventListener('change', (e) => { metro.config.countIn = e.target.checked; persist(); });
bindNumber('#timer-stop', () => settings.timerStopMin, (v) => { settings.timerStopMin = v; }, 0, 180);

// ---------- Presets ----------
function presetSummary(c) {
  const m = METERS.find((x) => x.id === c.meterId);
  return `${c.bpm} · ${m ? m.label : c.meterId}`;
}
function renderPresets() {
  const list = $('#preset-list');
  list.innerHTML = '';
  if (!presets.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = t('presetEmpty');
    list.appendChild(li);
    return;
  }
  presets.forEach((p, i) => {
    const li = document.createElement('li');
    const load = document.createElement('button');
    load.className = 'load';
    load.textContent = p.name;
    const small = document.createElement('small');
    small.textContent = presetSummary(p.config);
    load.appendChild(small);
    load.addEventListener('click', () => applyMetronomeConfig(p.config));
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = t('presetDelete');
    del.addEventListener('click', () => {
      presets.splice(i, 1);
      saveJson(PRESET_KEY, presets);
      renderPresets();
    });
    li.append(load, del);
    list.appendChild(li);
  });
}
$('#btn-preset-save').addEventListener('click', () => {
  const name = $('#preset-name').value.trim() || `${metro.config.bpm} BPM`;
  presets.push({ name, config: JSON.parse(JSON.stringify(metro.config)) });
  saveJson(PRESET_KEY, presets);
  $('#preset-name').value = '';
  renderPresets();
});

function applyMetronomeConfig(c) {
  const keepVolume = metro.config.volume;
  Object.assign(metro.config, JSON.parse(JSON.stringify(c)));
  metro.config.volume = c.volume ?? keepVolume;
  syncMetronomeControls();
  persist();
}

function syncMetronomeControls() {
  const c = metro.config;
  setBpm(c.bpm, { fromTrainer: true });
  selMeter.value = c.meterId;
  $('#sel-sub').value = c.subdivision;
  $('#sel-sound').value = c.sound;
  $('#rng-volume').value = Math.round(c.volume * 100);
  metro.setVolume(c.volume);
  $('#rng-subvolume').value = Math.round(c.subVolume * 100);
  $('#chk-trainer').checked = c.trainer.enabled;
  $('#tr-from').value = c.trainer.from;
  $('#tr-to').value = c.trainer.to;
  $('#tr-step').value = c.trainer.step;
  $('#tr-every').value = c.trainer.every;
  $('#chk-gap').checked = c.gap.enabled;
  $('#gap-play').value = c.gap.play;
  $('#gap-mute').value = c.gap.mute;
  $('#chk-countin').checked = c.countIn;
  $('#timer-stop').value = settings.timerStopMin;
  renderBeats();
  updateNoteSymbol();
}

// ---------- Einstellungen ----------
const dlg = $('#dlg-settings');
const chatCfg = () => settings.chat;

function fillModelSelects() {
  const cs = $('#set-claude-model');
  cs.innerHTML = '';
  CLAUDE_MODELS.forEach((m) => cs.add(new Option(m.label, m.id)));
  cs.value = chatCfg().claudeModel;

  const gs = $('#set-gemini-model');
  gs.innerHTML = '';
  const ids = new Set([GEMINI_DEFAULT_MODEL, ...(chatCfg().geminiModels || []), chatCfg().geminiModel]);
  ids.forEach((id) => id && gs.add(new Option(id === GEMINI_DEFAULT_MODEL ? `${id} (auto)` : id, id)));
  gs.value = chatCfg().geminiModel || GEMINI_DEFAULT_MODEL;
}

function updateProviderFields() {
  const gem = chatCfg().provider === 'gemini';
  $('#gemini-fields').hidden = !gem;
  $('#claude-fields').hidden = gem;
}

let settingsSnapshot = null;

function openSettings() {
  if (!dlg.open) settingsSnapshot = JSON.stringify(settings);
  $('#set-lang').value = getLanguage();
  $('#set-theme').value = settings.theme;
  $('#set-flash').checked = settings.flash;
  $('#set-provider').value = chatCfg().provider;
  $('#set-claude-key').value = chatCfg().claudeKey;
  $('#set-gemini-key').value = chatCfg().geminiKey;
  $('#set-profile').value = chatCfg().profile;
  fillModelSelects();
  updateProviderFields();
  if (!dlg.open) dlg.showModal();
}
$('#btn-settings').addEventListener('click', openSettings);
// Speichern übernimmt alle Änderungen, Abbrechen (oder Zurück-Taste) stellt den vorherigen Stand wieder her.
dlg.addEventListener('close', () => {
  if (dlg.returnValue === 'save') {
    persist();
    toast(t('saved'));
  } else if (settingsSnapshot) {
    const before = JSON.parse(settingsSnapshot);
    Object.keys(settings).forEach((k) => delete settings[k]);
    Object.assign(settings, before);
    persist();
    applyTheme();
    applyLanguage();
  }
  settingsSnapshot = null;
  dlg.returnValue = '';
  chatUI.refresh();
});

$('#set-provider').addEventListener('change', (e) => { chatCfg().provider = e.target.value; persist(); updateProviderFields(); });
$('#set-claude-key').addEventListener('change', (e) => { chatCfg().claudeKey = e.target.value.trim(); persist(); });
$('#set-gemini-key').addEventListener('change', (e) => { chatCfg().geminiKey = e.target.value.trim(); persist(); });
$('#set-claude-model').addEventListener('change', (e) => { chatCfg().claudeModel = e.target.value; persist(); });
$('#set-gemini-model').addEventListener('change', (e) => { chatCfg().geminiModel = e.target.value; persist(); });
$('#set-profile').addEventListener('change', (e) => { chatCfg().profile = e.target.value.trim(); persist(); });
document.querySelectorAll('.key-toggle').forEach((b) => b.addEventListener('click', () => {
  const inp = document.getElementById(b.dataset.for);
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  b.textContent = show ? t('hide') : t('show');
}));
$('#btn-gemini-models').addEventListener('click', async () => {
  chatCfg().geminiKey = $('#set-gemini-key').value.trim();
  persist();
  try {
    chatCfg().geminiModels = await listGeminiModels(chatCfg().geminiKey);
    persist();
    fillModelSelects();
    toast(t('modelsLoaded'));
  } catch {
    toast(t('modelsFailed'));
  }
});
$('#btn-clear-chat').addEventListener('click', () => { chatUI.clearHistory(); toast(t('chatCleared')); });
$('#set-lang').addEventListener('change', (e) => { settings.lang = e.target.value; persist(); applyLanguage(); });
$('#set-theme').addEventListener('change', (e) => { settings.theme = e.target.value; persist(); applyTheme(); });
$('#set-flash').addEventListener('change', (e) => { settings.flash = e.target.checked; persist(); });
matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);

$('#btn-export').addEventListener('click', () => {
  persist();
  // API-Schlüssel werden bewusst NICHT exportiert
  const safe = JSON.parse(JSON.stringify(settings));
  if (safe.chat) { delete safe.chat.claudeKey; delete safe.chat.geminiKey; }
  const data = { app: 'horn-app', version: APP_VERSION, settings: safe, presets };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `horn-app-einstellungen-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$('#btn-import').addEventListener('click', () => $('#file-import').click());
$('#file-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'horn-app' || !data.settings) throw new Error('format');
    const keys = { claudeKey: settings.chat?.claudeKey || '', geminiKey: settings.chat?.geminiKey || '' };
    Object.keys(settings).forEach((k) => delete settings[k]);
    Object.assign(settings, defaults, data.settings);
    settings.chat = { ...(settings.chat || {}), ...keys };
    presets = Array.isArray(data.presets) ? data.presets : [];
    saveJson(PRESET_KEY, presets);
    if (settings.metronome) applyMetronomeConfig(settings.metronome);
    persist();
    tunerUI.reload();
    chatUI.refresh();
    applyTheme();
    applyLanguage();
    toast(t('importDone'));
  } catch {
    toast(t('importFailed'));
  }
  e.target.value = '';
});

$('#app-version').textContent = APP_VERSION;

// ---------- Start der App ----------
applyTheme();
syncMetronomeControls();
applyLanguage();
showView(settings.view || 'metronome');
requestAnimationFrame(frame);

// Offline-Unterstützung
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
