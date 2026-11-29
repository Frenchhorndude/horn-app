// Oberfläche des Hilfe-Chats
import { askAI, buildSystemPrompt, ChatError, CLAUDE_MODELS, GEMINI_DEFAULT_MODEL } from './chat.js';

const $ = (sel) => document.querySelector(sel);
const HISTORY_KEY = 'hornapp.chat.v1';
const MAX_CONTEXT = 20; // so viele letzte Nachrichten gehen an die KI

export const CHAT_DEFAULTS = {
  provider: 'claude',
  claudeKey: '',
  claudeModel: CLAUDE_MODELS[0].id,
  geminiKey: '',
  geminiModel: GEMINI_DEFAULT_MODEL,
  profile: '',
};

const QUICK = {
  de: [
    ['Höhe', 'Meine Höhe kratzt und ist anstrengend. Was kann ich tun?'],
    ['Ausdauer', 'Mein Ansatz ermüdet in längeren Proben schnell. Wie baue ich Ausdauer auf?'],
    ['Tiefe', 'Meine tiefen Töne klingen dünn und unsicher. Wie bekomme ich mehr Klang in der Tiefe?'],
    ['Ansatz', 'Wie finde ich einen stabilen, entspannten Ansatz?'],
    ['Atmung & Stütze', 'Wie verbessere ich Atmung und Stütze beim Hornspielen?'],
    ['Bindungen', 'Wie übe ich saubere Bindungen über die Naturtöne (Lippenbindungen)?'],
    ['Zunge & Stoß', 'Meine Ansätze und mein Stoß sind unsauber. Welche Übungen helfen?'],
    ['Einspielen', 'Stell mir ein 15-minütiges Einspielprogramm für den Alltag zusammen.'],
    ['Lampenfieber', 'Ich bin vor Soli im Orchester sehr nervös. Was hilft mir?'],
  ],
  en: [
    ['High range', 'My high range sounds scratchy and feels strenuous. What can I do?'],
    ['Endurance', 'My embouchure tires quickly in long rehearsals. How do I build endurance?'],
    ['Low range', 'My low notes sound thin and insecure. How do I get more sound in the low range?'],
    ['Embouchure', 'How do I find a stable, relaxed embouchure?'],
    ['Breathing & support', 'How can I improve breathing and support when playing the horn?'],
    ['Lip slurs', 'How do I practise clean slurs across the harmonics (lip slurs)?'],
    ['Tonguing', 'My attacks and articulation are not clean. Which exercises help?'],
    ['Warm-up', 'Put together a 15-minute daily warm-up routine for me.'],
    ['Stage fright', 'I get very nervous before solos in the orchestra. What helps?'],
  ],
};

// ---------- Kleines, sicheres Markdown ----------
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function inline(s) {
  return s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}
export function renderMarkdown(src) {
  const lines = escapeHtml(src).split('\n');
  let html = '';
  let list = null; // 'ul' | 'ol'
  let para = [];
  const flushPara = () => { if (para.length) { html += `<p>${inline(para.join('<br>'))}</p>`; para = []; } };
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) { flushPara(); closeList(); continue; }
    if ((m = line.match(/^#{1,6}\s+(.*)$/))) { flushPara(); closeList(); html += `<h4>${inline(m[1])}</h4>`; continue; }
    if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
      flushPara();
      if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flushPara();
      if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += `<li>${inline(m[1])}</li>`;
      continue;
    }
    closeList();
    para.push(line);
  }
  flushPara();
  closeList();
  return html;
}

// Findet Tempoangaben wie "♩ = 60" in einer Antwort
export function findTempos(text) {
  const found = new Set();
  const re = /♩\s*=\s*(\d{2,3})/g;
  let m;
  while ((m = re.exec(text))) {
    const v = Number(m[1]);
    if (v >= 20 && v <= 300) found.add(v);
  }
  return [...found].slice(0, 4);
}

export function initChatUI({ settings, persist, t, getLanguage, openSettings, setMetronomeBpm }) {
  settings.chat = { ...CHAT_DEFAULTS, ...(settings.chat || {}) };
  const cfg = () => settings.chat;

  let history = [];
  try { history = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { history = []; }
  const saveHistory = () => { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(history)); } catch { /* voll */ } };

  let controller = null; // AbortController der laufenden Anfrage

  const list = $('#chat-list');
  const input = $('#chat-input');
  const sendBtn = $('#chat-send');

  function activeKey() {
    return cfg().provider === 'gemini' ? cfg().geminiKey : cfg().claudeKey;
  }
  function activeModel() {
    return cfg().provider === 'gemini' ? (cfg().geminiModel || GEMINI_DEFAULT_MODEL) : cfg().claudeModel;
  }
  function providerLabel() {
    if (cfg().provider === 'gemini') return `Gemini · ${activeModel()}`;
    const m = CLAUDE_MODELS.find((x) => x.id === cfg().claudeModel);
    return m ? m.label : 'Claude';
  }

  function scrollToEnd() {
    requestAnimationFrame(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }));
  }

  function tempoButtons(text) {
    const wrap = document.createElement('div');
    wrap.className = 'tempo-links';
    for (const bpm of findTempos(text)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = `${t('setMetronome')} ♩ = ${bpm}`;
      b.addEventListener('click', () => setMetronomeBpm(bpm));
      wrap.appendChild(b);
    }
    return wrap.childElementCount ? wrap : null;
  }

  function bubble(role, text) {
    const el = document.createElement('div');
    el.className = `msg ${role}`;
    const body = document.createElement('div');
    body.className = 'msg-body';
    if (role === 'assistant') body.innerHTML = renderMarkdown(text);
    else body.textContent = text;
    el.appendChild(body);
    if (role === 'assistant') {
      const tb = tempoButtons(text);
      if (tb) el.appendChild(tb);
    }
    return el;
  }

  function renderEmpty() {
    const box = document.createElement('div');
    box.className = 'chat-empty';
    const p = document.createElement('p');
    p.textContent = t('chatIntro');
    box.appendChild(p);
    if (!activeKey()) {
      const warn = document.createElement('div');
      warn.className = 'chat-notice';
      warn.textContent = t('chatNoKey');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn secondary small';
      b.textContent = t('openSettings');
      b.addEventListener('click', openSettings);
      warn.appendChild(document.createElement('br'));
      warn.appendChild(b);
      box.appendChild(warn);
    }
    const chips = document.createElement('div');
    chips.className = 'chips';
    for (const [label, q] of QUICK[getLanguage()] || QUICK.de) {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'chip';
      c.textContent = label;
      c.addEventListener('click', () => send(q));
      chips.appendChild(c);
    }
    box.appendChild(chips);
    return box;
  }

  function render() {
    list.innerHTML = '';
    $('#chat-provider').textContent = providerLabel();
    if (!history.length) {
      list.appendChild(renderEmpty());
      return;
    }
    for (const m of history) list.appendChild(bubble(m.role, m.content));
  }

  function errorText(err) {
    const map = {
      offline: 'errOffline', nokey: 'chatNoKey', badkey: 'errBadKey', limit: cfg().provider === 'gemini' ? 'errLimitGemini' : 'errLimit',
      credit: 'errCredit', overloaded: cfg().provider === 'gemini' ? 'errOverloadedGemini' : 'errOverloaded', network: 'errNetwork', unknown: 'errUnknown',
      model: 'errModel', timeout: 'errTimeout', blocked: 'errBlocked',
    };
    return t(map[err.code] || 'errUnknown');
  }

  function setBusy(busy) {
    sendBtn.classList.toggle('stop', busy);
    sendBtn.setAttribute('aria-label', busy ? t('stop') : t('send'));
    sendBtn.innerHTML = busy
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 20.5 21 12 3 3.5l2.6 7.2L15 12l-9.4 1.3z"/></svg>';
  }

  async function send(text) {
    const q = (text ?? input.value).trim();
    if (!q || controller) return;
    input.value = '';
    autoGrow();
    if (!history.length) list.innerHTML = '';
    history.push({ role: 'user', content: q });
    saveHistory();
    list.appendChild(bubble('user', q));

    const el = document.createElement('div');
    el.className = 'msg assistant';
    const body = document.createElement('div');
    body.className = 'msg-body typing';
    body.innerHTML = '<span class="dots"><i></i><i></i><i></i></span>';
    el.appendChild(body);
    list.appendChild(el);
    scrollToEnd();

    controller = new AbortController();
    setBusy(true);
    let answer = '';
    let pending = false;
    const paint = () => {
      pending = false;
      body.classList.remove('typing');
      body.innerHTML = renderMarkdown(answer);
    };
    try {
      await askAI({
        provider: cfg().provider,
        apiKey: activeKey(),
        model: activeModel(),
        system: buildSystemPrompt(getLanguage(), cfg().profile),
        messages: history.slice(-MAX_CONTEXT).map(({ role, content }) => ({ role, content })),
        signal: controller.signal,
        onText: (chunk) => {
          answer += chunk;
          if (!pending) { pending = true; requestAnimationFrame(paint); }
        },
      });
      paint();
      if (!answer.trim()) throw new ChatError('unknown', 'empty');
      history.push({ role: 'assistant', content: answer });
      saveHistory();
      const tb = tempoButtons(answer);
      if (tb) el.appendChild(tb);
    } catch (err) {
      if (err.name === 'AbortError') {
        if (answer.trim()) {
          paint();
          history.push({ role: 'assistant', content: answer });
          saveHistory();
        } else {
          el.remove();
        }
      } else {
        el.classList.add('error');
        body.classList.remove('typing');
        body.textContent = errorText(err);
        // Die unbeantwortete Frage bleibt im Eingabefeld, damit man sie erneut senden kann
        history.pop();
        saveHistory();
        input.value = q;
        autoGrow();
        if (err.code === 'nokey' || err.code === 'badkey') {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn secondary small';
          b.textContent = t('openSettings');
          b.addEventListener('click', openSettings);
          el.appendChild(b);
        }
        console.warn('Chat-Fehler', err.code, err.detail || '');
      }
    } finally {
      controller = null;
      setBusy(false);
      scrollToEnd();
    }
  }

  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }

  sendBtn.addEventListener('click', () => (controller ? controller.abort() : send()));
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      send();
    }
  });

  $('#chat-new').addEventListener('click', () => {
    controller?.abort();
    history = [];
    saveHistory();
    render();
  });

  setBusy(false);
  render();

  return {
    refresh: render,
    clearHistory() {
      history = [];
      saveHistory();
      render();
    },
  };
}
