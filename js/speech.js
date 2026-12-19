// js/speech.js – read a name aloud with the device's built-in voices (works offline on iPad).
const LANGS = { vi: 'vi-VN', en: 'en-US' };
let voices = [];

function loadVoices() {
  try { voices = speechSynthesis.getVoices(); } catch (e) { voices = []; }
}

export function initSpeech() {
  try {
    loadVoices();
    speechSynthesis.addEventListener('voiceschanged', loadVoices);
  } catch (e) { /* no speech support: names still show on screen */ }
}

export function say(text, lang) {
  try {
    const s = speechSynthesis;
    s.cancel();
    if (!text) return;
    const code = LANGS[lang] || LANGS.vi;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = code;
    u.rate = 0.85;
    const v = voices.find(v => v.lang.replace('_', '-') === code)
      || voices.find(v => v.lang.toLowerCase().startsWith(code.slice(0, 2)));
    if (v) u.voice = v;
    s.speak(u);
  } catch (e) { /* ignore */ }
}
