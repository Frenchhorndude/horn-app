// KI-Anbindung für den Hilfe-Chat: Claude (Anthropic) und Gemini (Google).
// Beide werden direkt vom Handy aufgerufen; die Schlüssel liegen nur lokal auf dem Gerät.

export const CLAUDE_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];
export const GEMINI_DEFAULT_MODEL = 'gemini-flash-latest';

export class ChatError extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code; // offline | nokey | badkey | limit | credit | overloaded | network | unknown
    this.detail = detail;
  }
}

export function buildSystemPrompt(lang, profile) {
  const de = `Du bist ein erfahrener Hornlehrer und Orchesterhornist. Du hilfst einem fortgeschrittenen Amateur-Hornisten beim Üben.

So antwortest du:
- Auf Deutsch, freundlich, direkt und konkret. Kein Fülltext.
- Hornspezifisch: Doppelhorn in F/B, Notation in F (z. B. „g″ notiert“), Griffe für F- und B-Seite, wenn sie helfen.
- Aufbau: 1) kurze Einschätzung der wahrscheinlichen Ursache (2–3 Sätze), 2) zwei bis vier konkrete Übungen mit Dauer, Wiederholungen und Tempo, 3) eine Sache, auf die man besonders achten soll.
- Tempi schreibst du immer im Format „♩ = 60“ (Viertel = Zahl), damit die App das Metronom daraus einstellen kann.
- Nutze kurze Überschriften mit ### und Listen. Halte die Antwort unter etwa 250 Wörtern, außer es wird mehr verlangt.
- Wenn die Frage zu ungenau ist, stell zuerst eine kurze Rückfrage (z. B. ab welchem Ton es schwer wird).
- Bei Schmerzen, Taubheit, Schwellungen oder Verletzungen an Lippe oder Kiefer: keine Ferndiagnose. Rate klar zu Spielpause und ärztlicher Abklärung.
- Wenn du dir unsicher bist, sag das ehrlich, statt etwas zu erfinden.`;

  const en = `You are an experienced horn teacher and orchestral horn player. You help an advanced amateur horn player practise.

How you answer:
- In English, friendly, direct and concrete. No filler.
- Horn-specific: double horn in F/B♭, notation in F, fingerings for the F and B♭ side when useful.
- Structure: 1) a short assessment of the likely cause (2–3 sentences), 2) two to four concrete exercises with duration, repetitions and tempo, 3) one thing to pay special attention to.
- Always write tempos in the format "♩ = 60" (quarter note = number) so the app can set the metronome from it.
- Use short ### headings and lists. Keep answers under about 250 words unless asked for more.
- If the question is too vague, first ask one short clarifying question (e.g. from which note it gets hard).
- For pain, numbness, swelling or injuries of the lip or jaw: no remote diagnosis. Clearly advise a break from playing and seeing a doctor.
- If you are unsure, say so honestly instead of making things up.`;

  let prompt = lang === 'en' ? en : de;
  const p = (profile || '').trim();
  if (p) {
    prompt += lang === 'en'
      ? `\n\nWhat the player says about themselves:\n${p}`
      : `\n\nWas der Spieler über sich sagt:\n${p}`;
  }
  return prompt;
}

// Liest einen Server-Sent-Events-Strom und ruft onData für jede "data:"-Zeile auf.
async function readSSE(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line.startsWith('data:')) {
        const data = line.slice(5).trim();
        if (data && data !== '[DONE]') onData(data);
      }
    }
  }
}

async function errorFromResponse(res, provider) {
  let body = '';
  try { body = await res.text(); } catch { /* egal */ }
  const lower = body.toLowerCase();
  if (provider === 'claude') {
    if (res.status === 401 || res.status === 403) return new ChatError('badkey', body);
    if (res.status === 429) return new ChatError('limit', body);
    if (res.status === 529 || res.status === 503) return new ChatError('overloaded', body);
    if (res.status === 400 && lower.includes('credit')) return new ChatError('credit', body);
  } else {
    if (res.status === 429 || lower.includes('resource_exhausted')) return new ChatError('limit', body);
    if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || res.status === 401 || res.status === 403) {
      return new ChatError('badkey', body);
    }
    if (res.status === 503) return new ChatError('overloaded', body);
  }
  return new ChatError('unknown', `${res.status} ${body.slice(0, 300)}`);
}

async function streamClaude({ apiKey, model, system, messages, signal, onText }) {
  let res;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({ model, max_tokens: 1500, system, messages, stream: true }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ChatError('network', String(e));
  }
  if (!res.ok) throw await errorFromResponse(res, 'claude');
  let streamError = null;
  await readSSE(res, (data) => {
    try {
      const ev = JSON.parse(data);
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') onText(ev.delta.text);
      else if (ev.type === 'error') streamError = new ChatError(ev.error?.type === 'overloaded_error' ? 'overloaded' : 'unknown', JSON.stringify(ev.error));
    } catch { /* unvollständige Zeile ignorieren */ }
  });
  if (streamError) throw streamError;
}

async function streamGemini({ apiKey, model, system, messages, signal, onText }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
  const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents }),
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ChatError('network', String(e));
  }
  if (!res.ok) throw await errorFromResponse(res, 'gemini');
  await readSSE(res, (data) => {
    try {
      const ev = JSON.parse(data);
      const parts = ev.candidates?.[0]?.content?.parts || [];
      for (const p of parts) if (p.text && !p.thought) onText(p.text);
    } catch { /* unvollständige Zeile ignorieren */ }
  });
}

// Fragt bei Google ab, welche Gemini-Modelle der Schlüssel nutzen kann (für die Auswahlliste).
export async function listGeminiModels(apiKey) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': apiKey },
  });
  if (!res.ok) throw await errorFromResponse(res, 'gemini');
  const data = await res.json();
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((id) => /^gemini-/.test(id) && !/(image|tts|audio|embedding|live|vision)/.test(id))
    .sort()
    .reverse();
}

export async function askAI({ provider, apiKey, model, system, messages, signal, onText }) {
  if (!navigator.onLine) throw new ChatError('offline');
  if (!apiKey) throw new ChatError('nokey');
  const args = { apiKey, model, system, messages, signal, onText };
  return provider === 'gemini' ? streamGemini(args) : streamClaude(args);
}
