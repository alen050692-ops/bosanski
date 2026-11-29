// Technik-Test: prüft Installation, Offline-Betrieb, Sprachausgabe und Speicher.

const PHRASES = [
  ['Dobar dan, kako si?', 'Guten Tag, wie geht es dir?'],
  ['Hvala lijepo, dobro sam.', 'Vielen Dank, mir geht es gut.'],
  ['Gdje je najbliža pekara?', 'Wo ist die nächste Bäckerei?'],
  ['Želim naučiti bosanski jezik.', 'Ich möchte die bosnische Sprache lernen.'],
  ['Vidimo se sutra.', 'Wir sehen uns morgen.'],
];

const $ = (id) => document.getElementById(id);
let phraseIndex = 0;

function setCheck(id, ok, text) {
  const el = $(id);
  el.textContent = text;
  el.className = ok ? 'ok' : 'warn';
}

// --- Sprachausgabe -------------------------------------------------------
// iOS hat keine bosnische Stimme; die kroatische (hr-HR) ist der Ersatz.

function croatianVoice() {
  if (!('speechSynthesis' in window)) return null;
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => v.lang.replace('_', '-').toLowerCase().startsWith('hr')) || null;
}

function updateVoiceCheck() {
  if (!('speechSynthesis' in window)) {
    setCheck('check-voice', false, 'Nicht unterstützt');
    return;
  }
  const voice = croatianVoice();
  if (voice) setCheck('check-voice', true, voice.name);
  else setCheck('check-voice', false, 'Nicht gefunden');
}

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'hr-HR';
  const voice = croatianVoice();
  if (voice) utterance.voice = voice;
  utterance.rate = 0.9;
  speechSynthesis.speak(utterance);
}

function showPhrase() {
  const [bs, de] = PHRASES[phraseIndex];
  $('phrase').textContent = bs;
  document.querySelector('.translation').textContent = de;
}

$('speak').addEventListener('click', () => speak(PHRASES[phraseIndex][0]));
$('next').addEventListener('click', () => {
  phraseIndex = (phraseIndex + 1) % PHRASES.length;
  showPhrase();
});

if ('speechSynthesis' in window) {
  // Stimmen werden asynchron geladen, auf iOS oft erst nach kurzer Zeit.
  speechSynthesis.addEventListener?.('voiceschanged', updateVoiceCheck);
  setTimeout(updateVoiceCheck, 500);
}
updateVoiceCheck();

// --- Installation --------------------------------------------------------

const installed =
  window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
setCheck('check-installed', installed, installed ? 'Ja' : 'Noch nicht');
$('install-hint').hidden = installed;

// --- Speicher ------------------------------------------------------------

try {
  const visits = Number(localStorage.getItem('visits') || 0) + 1;
  localStorage.setItem('visits', String(visits));
  setCheck('check-storage', true, `Ja (${visits}. Besuch)`);
} catch {
  setCheck('check-storage', false, 'Blockiert');
}

// --- Offline -------------------------------------------------------------

if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('sw.js')
    .then(() => navigator.serviceWorker.ready)
    .then(() => setCheck('check-offline', true, 'Ja'))
    .catch(() => setCheck('check-offline', false, 'Fehler'));
} else {
  setCheck('check-offline', false, 'Nicht unterstützt');
}
