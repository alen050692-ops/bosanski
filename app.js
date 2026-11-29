'use strict';

// Bosanski – Lernlogik und Oberfläche.
// Inhalte kommen aus data/cards.js (TOPICS, VOCAB, CLOZE).
// Der Fortschritt liegt ausschließlich im Speicher dieses Geräts (localStorage).

// --- Hilfen --------------------------------------------------------------

const app = document.getElementById('app');
const tabs = document.getElementById('tabs');

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Fortlaufende Tagesnummer in Ortszeit.
function today() {
  return Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

// --- Karten --------------------------------------------------------------

const BASE_CARDS = [];
VOCAB.forEach(([id, lvl, topic, bs, de, w, wde]) =>
  BASE_CARDS.push({ id, kind: 'vocab', lvl, topic, bs, de, w, wde }));
CLOZE.forEach(([id, lvl, cas, q, a, base, rule, de]) =>
  BASE_CARDS.push({ id, kind: 'cloze', lvl, topic: 'gram', cas, q, a, base, rule, de, bs: q.replace('___', a) }));
VERBS.forEach(([id, lvl, ipf, pf, de, e1, e1de, e2, e2de]) =>
  BASE_CARDS.push({ id, kind: 'verb', lvl, topic: 'verb', ipf, pf, de, e1, e1de, e2, e2de, bs: `${ipf}, ${pf}` }));

function allCards() {
  return BASE_CARDS.concat(
    S.custom.map((c) => ({ id: c.id, kind: 'vocab', lvl: 0, topic: 'eigene', bs: c.bs, de: c.de })));
}

function activeCards() {
  return allCards().filter((c) => !S.topics[c.topic]);
}

// --- Zustand -------------------------------------------------------------

const KEY = 'bosanski-state-v1';
const DEFAULTS = {
  cards: {},      // id -> { d: fällig am Tag, i: Abstand in Tagen, e: Faktor, r: Wiederholungen, l: Fehler }
  custom: [],     // eigene Karten: { id, bs, de }
  flags: {},      // als falsch markierte Karten
  topics: {},     // ausgeschaltete Themen
  prio: {},       // in der Einstufung nicht gewusst: kommt zuerst dran
  placed: false,  // Einstufung erledigt oder übersprungen
  streak: 0,
  lastDay: null,
  audio: true,
  typing: 'cloze', // Antworten tippen: 'off', 'cloze' (nur Lückensätze) oder 'all' (auch ganze Sätze)
  newPerDay: 12,  // Tagesgrenze für neue Karten
  newDay: null,   // Tag, für den newToday und newBonus gelten
  newToday: 0,
  newBonus: 0,

  // Spielelemente
  xp: 0,
  goal: 150,      // Tagesziel in XP
  days: {},       // Tag -> XP an diesem Tag (letzte 60 Tage)
  badges: {},     // Abzeichen-ID -> Tag, an dem es verdient wurde
  stats: { answers: 0, typedOk: 0, bestCombo: 0, sessions: 0, goalDays: 0, longSession: false },
  gameInit: false,
};

// Ergänzt fehlende Felder, auch in Sicherungen aus älteren Versionen.
function normalize(data) {
  const s = Object.assign(structuredClone(DEFAULTS), data);
  s.stats = Object.assign(structuredClone(DEFAULTS.stats), data.stats);
  if (!s.gameInit) {
    // Wer schon vor den Spielelementen gelernt hat, bekommt die bisherigen
    // Antworten als Startguthaben angerechnet.
    const reviews = Object.values(s.cards).reduce((sum, st) => sum + (st.r || 0), 0);
    s.xp = 10 * reviews;
    s.stats.answers = reviews;
    s.gameInit = true;
  }
  return s;
}

function loadState() {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    return normalize({});
  }
}

let S = loadState();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { /* Speicher voll oder blockiert */ }
}

// --- Wiederholung mit Abstand --------------------------------------------
// Bewertung: 0 = Nochmal, 1 = Schwer, 2 = Gut, 3 = Leicht.

function schedule(prev, grade) {
  const st = prev ? Object.assign({}, prev) : { i: 0, e: 2.5, r: 0, l: 0 };
  if (grade === 0) {
    st.i = 0;
    st.e = Math.max(1.3, st.e - 0.2);
    st.l += 1;
  } else if (grade === 1) {
    st.i = Math.max(1, Math.round(st.i * 1.2));
    st.e = Math.max(1.3, st.e - 0.15);
  } else if (grade === 2) {
    st.i = st.i < 1 ? 1 : Math.max(st.i + 1, Math.round(st.i * st.e));
  } else {
    st.i = st.i < 1 ? 4 : Math.max(st.i + 2, Math.round(st.i * st.e * 1.3));
    st.e += 0.15;
  }
  st.r += 1;
  st.d = today() + st.i;
  return st;
}

function intervalLabel(days) {
  if (days === 0) return 'gleich';
  if (days === 1) return 'morgen';
  if (days < 30) return `${days} Tage`;
  if (days < 365) return `${Math.round(days / 30)} Mon.`;
  return `${(days / 365).toFixed(1)} J.`;
}

// Reihenfolge neuer Karten: erst was in der Einstufung nicht gewusst wurde,
// dann nach Stufe.
function newCards(list) {
  return list
    .filter((c) => !S.cards[c.id])
    .sort((a, b) =>
      (S.prio[b.id] ? 1 : 0) - (S.prio[a.id] ? 1 : 0) || a.lvl - b.lvl || hash(a.id) - hash(b.id));
}

// Wortschatz und Grammatik (Lückensätze, Verbpaare) im Verhältnis 2:1
// einführen. Gezählt wird pro Einheit, damit die Einstufung das Verhältnis
// nicht verzerrt.
function nextNew(fresh) {
  const wantGram = sess.newC * 2 < sess.newV - 1;
  const card = fresh.find((c) => (c.kind !== 'vocab') === wantGram) || fresh[0];
  if (card.kind === 'vocab') sess.newV += 1;
  else sess.newC += 1;
  return card;
}

function queueAgain(card, after) {
  sess.again.push({ card, at: sess.done + after });
  sess.again.sort((a, b) => a.at - b.at);
}

// Wie viele neue Karten heute noch eingeführt werden dürfen.
function newLeft() {
  if (S.newDay !== today()) {
    S.newDay = today();
    S.newToday = 0;
    S.newBonus = 0;
  }
  return Math.max(0, S.newPerDay + S.newBonus - S.newToday);
}

function counts() {
  const t = today();
  const list = activeCards();
  const fresh = list.filter((c) => !S.cards[c.id]).length;
  return {
    due: list.filter((c) => S.cards[c.id] && S.cards[c.id].d <= t).length,
    fresh,
    freshToday: Math.min(fresh, newLeft()),
    learned: list.filter((c) => S.cards[c.id]).length,
    streak: S.lastDay !== null && S.lastDay >= t - 1 ? S.streak : 0,
  };
}

function touchStreak() {
  const t = today();
  if (S.lastDay === t) return;
  S.streak = S.lastDay === t - 1 ? S.streak + 1 : 1;
  S.lastDay = t;
}

// --- Spielelemente -------------------------------------------------------

const LEVEL_TITLES = [
  [1, 'Početnik', 'Anfänger'],
  [3, 'Učenik', 'Schüler'],
  [5, 'Komšija', 'Nachbar'],
  [8, 'Rođak', 'Verwandter'],
  [12, 'Domaćin', 'Gastgeber'],
  [16, 'Majstor', 'Meister'],
  [20, 'Profesor', 'Professor'],
  [25, 'Gazda', 'Chef'],
];

// Level n beginnt bei 50·n·(n−1) XP: 0, 100, 300, 600, 1000, 1500, …
const levelStart = (n) => 50 * n * (n - 1);

function levelInfo(xp) {
  let n = 1;
  while (levelStart(n + 1) <= xp) n += 1;
  const [, title, de] = LEVEL_TITLES.filter(([from]) => from <= n).pop();
  return { n, title, de, into: xp - levelStart(n), span: levelStart(n + 1) - levelStart(n) };
}

const dayXp = (d = today()) => S.days[d] || 0;
const sureCount = () => Object.values(S.cards).filter((st) => st.i >= 14).length;

function addXp(n) {
  const t = today();
  S.xp += n;
  S.days[t] = dayXp(t) + n;
  Object.keys(S.days).forEach((k) => { if (Number(k) < t - 60) delete S.days[k]; });
}

// Punkte pro Antwort: Bewertung, neue Karte, richtig getippt, Serienbonus.
function xpFor(grade, isNew) {
  let xp = [2, 6, 10, 12][grade];
  if (isNew) xp += 3;
  if (sess.verdict === 'ok') xp += 5;
  else if (sess.verdict === 'near') xp += 2;
  if (grade >= 2) xp += Math.min(sess.combo, 10);
  return xp;
}

// [ID, Name, Bedingung als Text, Prüfung]
const BADGES = [
  ['start', 'Prvi korak', 'Erste Lerneinheit abgeschlossen', (s) => s.sessions >= 1],
  ['streak3', 'Tri dana', '3 Tage in Folge gelernt', () => S.streak >= 3],
  ['streak7', 'Sedmica', '7 Tage in Folge gelernt', () => S.streak >= 7],
  ['streak30', 'Mjesec dana', '30 Tage in Folge gelernt', () => S.streak >= 30],
  ['goal7', 'Cilj', 'Tagesziel an 7 Tagen erreicht', (s) => s.goalDays >= 7],
  ['goal30', 'Disciplina', 'Tagesziel an 30 Tagen erreicht', (s) => s.goalDays >= 30],
  ['ans100', 'Stotka', '100 Karten beantwortet', (s) => s.answers >= 100],
  ['ans1000', 'Hiljadu', '1000 Karten beantwortet', (s) => s.answers >= 1000],
  ['combo10', 'Niz', '10 richtige Antworten in Folge', (s) => s.bestCombo >= 10],
  ['combo30', 'Bez greške', '30 richtige Antworten in Folge', (s) => s.bestCombo >= 30],
  ['typed50', 'Pisar', '50 Antworten richtig getippt', (s) => s.typedOk >= 50],
  ['sure100', 'Temelj', '100 Karten sicher', () => sureCount() >= 100],
  ['verbs', 'Glagoli', 'Alle Verbpaare angefangen', () => VERBS.every((v) => S.cards[v[0]])],
  ['own10', 'Sakupljač', '10 eigene Karten angelegt', () => S.custom.length >= 10],
  ['marathon', 'Maraton', '30 Minuten am Stück gelernt', (s) => s.longSession],
  ['level10', 'Deseti nivo', 'Level 10 erreicht', () => levelInfo(S.xp).n >= 10],
];

function checkBadges() {
  const earned = [];
  BADGES.forEach(([id, , , test]) => {
    if (!S.badges[id] && test(S.stats)) {
      S.badges[id] = today();
      earned.push(id);
    }
  });
  if (sess && view === 'session') sess.newBadges.push(...earned);
  return earned;
}

function badgeHtml([id, name, text]) {
  const day = S.badges[id];
  const when = day ? new Date(day * 864e5).toLocaleDateString('de-DE', { timeZone: 'UTC', day: 'numeric', month: 'short' }) : '';
  return `
    <li class="badge ${day ? 'on' : ''}">
      <i aria-hidden="true">${esc(name.charAt(0))}</i>
      <div><strong lang="bs">${esc(name)}</strong><span>${esc(text)}</span>${day ? `<small>${when}</small>` : ''}</div>
    </li>`;
}

const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function weekHtml() {
  const t = today();
  let out = '';
  for (let d = t - 6; d <= t; d++) {
    const xp = dayXp(d);
    const cls = xp >= S.goal ? 'met' : xp > 0 ? 'act' : '';
    out += `<div class="day ${cls} ${d === t ? 'today' : ''}"><i></i><span>${WEEKDAYS[new Date(d * 864e5).getUTCDay()]}</span></div>`;
  }
  return `<div class="week">${out}</div>`;
}

// --- Sprachausgabe -------------------------------------------------------
// iOS hat keine bosnische Stimme; die kroatische (hr-HR) ist der Ersatz.

function croatianVoice() {
  if (!('speechSynthesis' in window)) return null;
  return speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-').toLowerCase().startsWith('hr')) || null;
}

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'hr-HR';
  const voice = croatianVoice();
  if (voice) u.voice = voice;
  u.rate = 0.9;
  speechSynthesis.speak(u);
}

if ('speechSynthesis' in window) speechSynthesis.getVoices();

// --- Lerneinheit ---------------------------------------------------------

let view = 'home';
let sess = null;
let place = null;
let notice = '';

function startSession(minutes) {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  sess = {
    start: Date.now(),
    limit: minutes * 60000,
    done: 0,
    fresh: 0,
    again: [],        // falsch beantwortete Karten kommen nach ein paar anderen zurück
    seen: new Set(),
    steps: new Set(),  // neue Wörter, die in dieser Einheit noch einmal aktiv abgefragt werden
    newV: 0,
    newC: 0,
    sinceNew: 0,
    combo: 0,
    bestCombo: 0,
    xp: 0,
    lastXp: 0,
    newBadges: [],
    levelBefore: levelInfo(S.xp).n,
    goalHit: false,
    card: null,
    mode: null,
    revealed: false,
    timer: setInterval(tick, 1000),
  };
  view = 'session';
  nextCard();
}

function pickNext() {
  const t = today();
  if (sess.again.length && sess.again[0].at <= sess.done) return sess.again.shift().card;

  const list = activeCards().filter((c) => !sess.seen.has(c.id));
  const due = list
    .filter((c) => S.cards[c.id] && S.cards[c.id].d <= t)
    .sort((a, b) => S.cards[a.id].d - S.cards[b.id].d || hash(a.id) - hash(b.id));
  const fresh = newLeft() > 0 ? newCards(list) : [];

  // Auch bei vielen fälligen Karten kommt regelmäßig etwas Neues dazu.
  if (due.length && !(fresh.length && sess.sinceNew >= 3)) {
    sess.sinceNew += 1;
    return due[0];
  }
  if (fresh.length) {
    sess.sinceNew = 0;
    return nextNew(fresh);
  }
  if (due.length) return due[0];
  if (sess.again.length) return sess.again.shift().card;
  return null;
}

function modeFor(card) {
  if (card.kind === 'cloze') return 'cloze';
  const st = S.cards[card.id];
  if (card.kind === 'verb') return !st || st.r === 0 ? 'verbIntro' : 'verb';
  if (!st || st.r === 0) return 'intro';            // neues Wort: erst erkennen
  if (S.audio && croatianVoice() && Math.random() < 0.25) return 'listen';
  return 'active';                                   // dann aktiv abrufen
}

function nextCard() {
  if (Date.now() - sess.start >= sess.limit) return finishSession();
  const card = pickNext();
  if (!card) return finishSession();
  sess.card = card;
  sess.mode = modeFor(card);
  sess.revealed = false;
  sess.typed = '';
  sess.verdict = null;
  sess.seen.add(card.id);
  render();
  sess.lastXp = 0;   // die „+XP“-Anzeige erscheint nur einmal, direkt nach der Bewertung
  if (S.audio && ['intro', 'listen', 'verbIntro'].includes(sess.mode)) speak(card.bs);
  const input = document.getElementById('answer');
  if (input) input.focus({ preventScroll: true });
}

function reveal() {
  sess.revealed = true;
  render();
  if (S.audio && ['active', 'cloze', 'verb'].includes(sess.mode)) speak(sess.card.bs);
}

// --- Getippte Antworten --------------------------------------------------

function typingFor(mode) {
  return (S.typing !== 'off' && (mode === 'cloze' || mode === 'verb')) || (S.typing === 'all' && mode === 'active');
}

const norm = (s) =>
  s.toLowerCase().replace(/[.,!?;:„“”"'()]/g, '').replace(/\s+/g, ' ').trim();

// Ohne Sonderzeichen: erkennt Antworten, die bis auf č, ć, š, ž, đ stimmen.
const fold = (s) =>
  norm(s).replace(/[čć]/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/đ|dj/g, 'd');

// Gleichwertige Schreibweisen, die ebenfalls als richtig gelten.
function variants(target) {
  const t = norm(target);
  return [
    t,
    t.replace(/\b(tvog|mog|svog|tog)\b/g, '$1a'),
    t.replace(/\bmom\b/g, 'mome'),
    t.replace(/\bjavit ću\b/g, 'javiću'),
  ];
}

function check() {
  const raw = document.getElementById('answer').value;
  if (raw.trim()) {
    const c = sess.card;
    const targets = sess.mode === 'cloze' ? [c.a]
      : sess.mode === 'verb' ? [`${c.ipf} ${c.pf}`, `${c.pf} ${c.ipf}`]   // Reihenfolge egal
      : [c.bs];
    const typed = raw.replace(/\//g, ' ');
    const all = targets.flatMap(variants);
    sess.typed = raw.trim();
    if (all.includes(norm(typed))) sess.verdict = 'ok';
    else if (all.map(fold).includes(fold(typed))) sess.verdict = 'near';
    else sess.verdict = 'no';
  }
  reveal();
}

function verdictHtml() {
  if (!sess.verdict) return '';
  if (sess.verdict === 'ok') return '<p class="verdict ok">Richtig getippt</p>';
  const yours = `Du hast geschrieben: <span lang="bs">${esc(sess.typed)}</span>`;
  return sess.verdict === 'near'
    ? `<p class="verdict near">Fast – nur die Sonderzeichen stimmen nicht. ${yours}</p>`
    : `<p class="verdict no">Nicht ganz. ${yours}</p>`;
}

function rate(grade) {
  const card = sess.card;
  const isNew = !S.cards[card.id];
  if (isNew) {
    sess.fresh += 1;
    newLeft();          // stellt sicher, dass der Zähler zum heutigen Tag gehört
    S.newToday += 1;
  }

  // Ein neues Wort kommt ein paar Karten später noch einmal, dann als aktive
  // Abfrage (Deutsch → Bosnisch) oder Höraufgabe. Diese Zwischenrunde ändert
  // den Plan nur, wenn sie danebengeht.
  const step = sess.steps.delete(card.id);
  if (!step || grade === 0) S.cards[card.id] = schedule(S.cards[card.id], grade);

  if (grade === 0) queueAgain(card, 3);
  else if (isNew && card.kind !== 'cloze' && grade < 3) {
    sess.steps.add(card.id);
    queueAgain(card, 4);
  }

  // Punkte, Serie, Tagesziel
  const goalBefore = dayXp() >= S.goal;
  sess.combo = grade >= 2 && sess.verdict !== 'no' ? sess.combo + 1 : 0;
  sess.bestCombo = Math.max(sess.bestCombo, sess.combo);
  S.stats.bestCombo = Math.max(S.stats.bestCombo, sess.combo);
  S.stats.answers += 1;
  if (sess.verdict === 'ok') S.stats.typedOk += 1;
  const xp = xpFor(grade, isNew);
  addXp(xp);
  sess.xp += xp;
  sess.lastXp = xp;
  if (!goalBefore && dayXp() >= S.goal) {
    S.stats.goalDays += 1;
    sess.goalHit = true;
  }

  sess.done += 1;
  touchStreak();
  checkBadges();
  save();
  nextCard();
}

function finishSession() {
  clearInterval(sess.timer);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  sess.elapsed = Date.now() - sess.start;
  if (sess.done > 0) S.stats.sessions += 1;
  if (sess.elapsed >= 29.5 * 60000) S.stats.longSession = true;
  checkBadges();
  save();
  view = 'summary';
  render();
}

function tick() {
  const bar = document.getElementById('bar');
  const left = document.getElementById('left');
  if (!bar || !sess) return;
  const elapsed = Date.now() - sess.start;
  bar.style.width = `${Math.min(100, (elapsed / sess.limit) * 100)}%`;
  const rest = Math.max(0, Math.ceil((sess.limit - elapsed) / 1000));
  left.textContent = `${Math.floor(rest / 60)}:${String(rest % 60).padStart(2, '0')}`;
}

// --- Einstufung ----------------------------------------------------------

function startPlacement() {
  const items = [];
  for (const lvl of [1, 2, 3]) {
    const pool = BASE_CARDS.filter((c) => c.lvl === lvl);
    items.push(...shuffle(pool.filter((c) => c.kind === 'vocab')).slice(0, 5));
    items.push(...shuffle(pool.filter((c) => c.kind === 'cloze')).slice(0, 3));
  }
  place = { items, idx: 0, known: {}, revealed: false };
  view = 'place';
  render();
}

function knownState(id) {
  const i = 14 + (hash(id) % 21);   // verteilt die Kontrolle über die nächsten Wochen
  return { d: today() + i, i, e: 2.5, r: 1, l: 0 };
}

function finishPlacement() {
  place.result = [1, 2, 3].map((lvl) => {
    const tested = place.items.filter((c) => c.lvl === lvl);
    const known = tested.filter((c) => place.known[c.id]).length;
    const pass = known / tested.length >= 0.75;
    tested.forEach((c) => {
      if (S.cards[c.id]) return;
      if (place.known[c.id]) S.cards[c.id] = knownState(c.id);
      else S.prio[c.id] = true;
    });
    if (pass) {
      BASE_CARDS.filter((c) => c.lvl === lvl && !S.cards[c.id] && !tested.includes(c))
        .forEach((c) => { S.cards[c.id] = knownState(c.id); });
    }
    return { lvl, known, total: tested.length, pass };
  });
  S.placed = true;
  save();
  view = 'placeResult';
  render();
}

// --- Eigene Karten -------------------------------------------------------

const PROMPT = [
  'Erstelle mir Lernkarten für Bosnisch (bosnischer Standard, ijekavisch).',
  'Thema: [HIER DAS THEMA EINTRAGEN]',
  'Gib 20 natürliche, alltagstaugliche Beispielsätze aus.',
  'Format: genau eine Karte pro Zeile, bosnischer Satz | deutsche Übersetzung',
  'Keine Nummerierung, keine Überschrift, kein weiterer Text.',
].join('\n');

function addCustom(bs, de) {
  bs = bs.trim();
  de = de.trim();
  if (!bs || !de) return false;
  if (allCards().some((c) => c.bs.toLowerCase() === bs.toLowerCase())) return false;
  S.custom.push({ id: `x${Date.now().toString(36)}${S.custom.length}`, bs, de });
  return true;
}

function importText(text) {
  let added = 0;
  let skipped = 0;
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('[')) {
    try {
      JSON.parse(trimmed).forEach((row) => {
        if (row && addCustom(String(row.bs || ''), String(row.de || ''))) added += 1;
        else skipped += 1;
      });
    } catch {
      return { added: 0, skipped: 0, error: true };
    }
  } else {
    trimmed.split('\n').forEach((line) => {
      line = line.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim();
      if (!line) return;
      const parts = line.split(/\s*[|\t;]\s*/);
      if (parts.length >= 2 && addCustom(parts[0], parts[1])) added += 1;
      else skipped += 1;
    });
  }
  save();
  return { added, skipped };
}

// --- Ansichten -----------------------------------------------------------

function topicLabel(card) {
  return card.kind === 'cloze' ? card.cas : TOPICS[card.topic];
}

function clozeHtml(card, filled) {
  const [before, after] = card.q.split('___');
  const gap = filled ? `<mark>${esc(card.a)}</mark>` : '<span class="gap"></span>';
  return `${esc(before)}${gap}${esc(after)}`;
}

const sayBtn = (text) =>
  `<button class="say" data-act="sayText" data-arg="${esc(text)}" aria-label="Anhören">▶</button>`;

function verbHtml(card, mode, revealed) {
  const ask = mode === 'verbIntro' ? 'Neues Verbpaar – was heißt das?' : 'Wie heißt das Verbpaar?';
  const pair = `<p class="big" lang="bs">${esc(card.ipf)} / ${esc(card.pf)}</p>`;
  if (!revealed) {
    return mode === 'verbIntro'
      ? `<p class="ask">${ask}</p>${pair}`
      : `<p class="ask">${ask}</p><p class="big">${esc(card.de)}</p><p class="base">unvollendet / vollendet</p>`;
  }
  return `
    <p class="ask">${ask}</p>${pair}<p class="sub">${esc(card.de)}</p>
    <div class="aspect">
      <p class="lbl">Unvollendet · Vorgang, Gewohnheit</p>
      <p class="ex" lang="bs">${sayBtn(card.e1)}<span>${esc(card.e1)}</span></p>
      <p class="sub">${esc(card.e1de)}</p>
      <p class="lbl">Vollendet · abgeschlossen, einmalig</p>
      <p class="ex" lang="bs">${sayBtn(card.e2)}<span>${esc(card.e2)}</span></p>
      <p class="sub">${esc(card.e2de)}</p>
    </div>`;
}

function promptHtml(card, mode, revealed) {
  if (card.kind === 'verb') return verbHtml(card, mode, revealed);
  if (mode === 'cloze') {
    return revealed
      ? `<p class="ask">Welche Form passt?</p>
         <p class="big" lang="bs">${clozeHtml(card, true)}</p>
         <p class="sub">${esc(card.de)}</p>
         <p class="rule">${esc(card.rule)}</p>`
      : `<p class="ask">Welche Form passt?</p>
         <p class="big" lang="bs">${clozeHtml(card, false)}</p>
         <p class="base">(${esc(card.base)})</p>
         <p class="sub">${esc(card.de)}</p>`;
  }

  const word = card.w ? `<p class="word"><span lang="bs">${esc(card.w)}</span> · ${esc(card.wde)}</p>` : '';
  const answer = `<p class="big" lang="bs">${esc(card.bs)}</p><p class="sub">${esc(card.de)}</p>${word}`;

  if (mode === 'intro') {
    return revealed
      ? `<p class="ask">Neu – was heißt das?</p>${answer}`
      : `<p class="ask">Neu – was heißt das?</p><p class="big" lang="bs">${esc(card.bs)}</p>`;
  }
  if (mode === 'listen') {
    return revealed
      ? `<p class="ask">Hör zu – verstehst du den Satz?</p>${answer}`
      : `<p class="ask">Hör zu – verstehst du den Satz?</p>
         <button class="play" data-act="say" aria-label="Noch einmal anhören">▶</button>`;
  }
  return revealed
    ? `<p class="ask">Wie sagst du das auf Bosnisch?</p>${answer}`
    : `<p class="ask">Wie sagst du das auf Bosnisch?</p><p class="big">${esc(card.de)}</p>`;
}

function viewHome() {
  const c = counts();
  const nothing = c.due === 0 && c.freshToday === 0;
  const doneText = c.fresh > 0
    ? `<p>Für heute ist alles erledigt: nichts fällig, und die ${S.newPerDay + S.newBonus} neuen Karten des Tages sind geschafft.</p>
       <button class="wide secondary" data-act="bonus">10 weitere neue Karten</button>`
    : '<p>Es gibt keine neuen Karten mehr und nichts ist fällig. Schalte unter „Mehr“ weitere Themen ein oder füge eigene Karten hinzu.</p>';
  const placement = S.placed ? '' : `
    <section class="card accent">
      <h2>Einstufung</h2>
      <p>24 kurze Aufgaben, etwa 5 Minuten. Danach überspringt die App, was du schon sicher kannst.</p>
      <div class="row">
        <button data-act="place">Einstufung starten</button>
        <button class="secondary" data-act="skipPlace">Überspringen</button>
      </div>
    </section>`;

  const lv = levelInfo(S.xp);
  const todayXp = dayXp();
  const goalPct = Math.min(100, Math.round((todayXp / S.goal) * 100));
  const earned = BADGES.filter(([id]) => S.badges[id]);
  const latest = earned.slice().sort((a, b) => S.badges[b[0]] - S.badges[a[0]]).slice(0, 3);

  return `
    <header>
      <p class="eyebrow">Bosanski</p>
      <h1>Zdravo!</h1>
    </header>
    ${placement}
    <section class="card level">
      <div class="lvl-top">
        <div class="ring ${todayXp >= S.goal ? 'done' : ''}" style="--p:${goalPct}">
          <span><strong>${todayXp}</strong><small>/ ${S.goal} XP</small></span>
        </div>
        <div class="lvl-info">
          <p class="lvl-name">Level ${lv.n} · <span lang="bs">${lv.title}</span></p>
          <p class="muted">${lv.de} · ${S.xp} XP</p>
          <div class="xpbar"><i style="width:${(lv.into / lv.span) * 100}%"></i></div>
          <p class="muted small">Noch ${lv.span - lv.into} XP bis Level ${lv.n + 1}</p>
        </div>
      </div>
      ${weekHtml()}
    </section>
    <section class="card">
      <h2>Wie viel Zeit hast du?</h2>
      ${nothing
        ? doneText
        : `<div class="durations">
            ${[5, 10, 15, 30].map((m) => `<button data-act="start" data-arg="${m}">${m}<small>Min.</small></button>`).join('')}
          </div>
          <p class="muted hint">Heute: ${c.due} fällig, bis zu ${c.freshToday} neue.</p>`}
    </section>
    <section class="stats">
      <div><strong>${c.due}</strong><span>Fällig</span></div>
      <div><strong>${c.fresh}</strong><span>Neu</span></div>
      <div><strong>${c.learned}</strong><span>Gelernt</span></div>
      <div><strong>${c.streak}</strong><span>${c.streak === 1 ? 'Tag' : 'Tage'} in Folge</span></div>
    </section>
    <section class="card">
      <h2>Abzeichen · ${earned.length} von ${BADGES.length}</h2>
      ${latest.length
        ? `<ul class="badges">${latest.map(badgeHtml).join('')}</ul>`
        : '<p class="muted">Noch keine. Das erste gibt es nach deiner ersten Lerneinheit.</p>'}
      <button class="wide secondary" data-act="go" data-arg="badges">Alle Abzeichen</button>
    </section>`;
}

function viewBadges() {
  const earned = BADGES.filter(([id]) => S.badges[id]);
  const open = BADGES.filter(([id]) => !S.badges[id]);
  return `
    <header>
      <p class="eyebrow">Erfolge</p>
      <h1>Abzeichen</h1>
    </header>
    <section class="card">
      <h2>Verdient · ${earned.length}</h2>
      ${earned.length ? `<ul class="badges">${earned.map(badgeHtml).join('')}</ul>` : '<p class="muted">Noch keine.</p>'}
    </section>
    <section class="card">
      <h2>Noch offen · ${open.length}</h2>
      <ul class="badges">${open.map(badgeHtml).join('')}</ul>
    </section>
    <button class="wide secondary" data-act="home">Zurück</button>`;
}

function viewSession() {
  const { card, mode, revealed } = sess;
  const st = S.cards[card.id];
  const flagged = !!S.flags[card.id];
  const grades = ['Nochmal', 'Schwer', 'Gut', 'Leicht'];

  const typing = !revealed && typingFor(mode);
  let actions;
  if (revealed) {
    actions = `${verdictHtml()}<div class="grades">${grades.map((g, i) =>
      `<button class="g${i}" data-act="rate" data-arg="${i}">${g}<small>${intervalLabel(
        sess.steps.has(card.id) && i > 0 ? st.i : schedule(st, i).i)}</small></button>`).join('')}</div>`;
  } else if (typing) {
    actions = `
      <input id="answer" lang="bs" placeholder="${{ cloze: 'Fehlende Form tippen', verb: 'unvollendet / vollendet' }[mode] || 'Auf Bosnisch tippen'}"
        autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
      <div class="chars">${['č', 'ć', 'š', 'ž', 'đ'].map((ch) => `<button data-act="char" data-arg="${ch}">${ch}</button>`).join('')}</div>
      <button class="wide" data-act="check">Prüfen</button>`;
  } else {
    actions = '<button class="wide" data-act="reveal">Aufdecken</button>';
  }

  return `
    <div class="sessbar">
      <button class="link" data-act="quit">Beenden</button>
      <div class="progress"><i id="bar"></i></div>
      ${sess.combo >= 3 ? `<span class="pill">Serie ${sess.combo}</span>` : ''}
      <span id="left"></span>
    </div>
    ${sess.lastXp ? `<div class="gain" aria-live="polite">+${sess.lastXp} XP</div>` : ''}
    <section class="card study${typing ? ' compact' : ''}">
      <p class="tag">${esc(topicLabel(card))} · ${st ? 'Wiederholung' : 'Neu'}</p>
      ${promptHtml(card, mode, revealed)}
    </section>
    ${actions}
    <div class="minor">
      ${revealed || mode === 'intro' || mode === 'verbIntro' ? '<button class="link" data-act="say">Anhören</button>' : '<span></span>'}
      ${revealed ? `<button class="link" data-act="flag">${flagged ? 'Als falsch markiert ✓' : 'Stimmt nicht?'}</button>` : ''}
    </div>`;
}

function viewSummary() {
  const c = counts();
  const lv = levelInfo(S.xp);
  const todayXp = dayXp();
  const goalText = todayXp >= S.goal
    ? (sess.goalHit ? 'Tagesziel geschafft!' : 'Das Tagesziel hattest du heute schon erreicht.')
    : `Noch ${S.goal - todayXp} XP bis zum Tagesziel.`;
  const fresh = BADGES.filter(([id]) => sess.newBadges.includes(id));

  return `
    <header>
      <p class="eyebrow">Geschafft</p>
      <h1>Bravo!</h1>
    </header>
    <section class="stats">
      <div><strong>${sess.done}</strong><span>Karten</span></div>
      <div><strong>+${sess.xp}</strong><span>XP</span></div>
      <div><strong>${sess.bestCombo}</strong><span>Beste Serie</span></div>
      <div><strong>${c.streak}</strong><span>${c.streak === 1 ? 'Tag' : 'Tage'} in Folge</span></div>
    </section>
    ${lv.n > sess.levelBefore ? `
      <section class="card accent celebrate">
        <p class="eyebrow">Aufgestiegen</p>
        <p class="lvl-name">Level ${lv.n} · <span lang="bs">${lv.title}</span></p>
        <p class="muted">${lv.de}</p>
      </section>` : ''}
    <section class="card">
      <h2>Tagesziel</h2>
      <div class="xpbar"><i style="width:${Math.min(100, (todayXp / S.goal) * 100)}%"></i></div>
      <p class="goal-text">${todayXp} von ${S.goal} XP. ${goalText}</p>
    </section>
    ${fresh.length ? `
      <section class="card accent">
        <h2>Neue Abzeichen</h2>
        <ul class="badges">${fresh.map(badgeHtml).join('')}</ul>
      </section>` : ''}
    <section class="card">
      <p>${c.due > 0 ? `Heute sind noch ${c.due} Karten fällig.` : 'Für heute sind alle Wiederholungen erledigt.'}</p>
      <button class="wide" data-act="home">Fertig</button>
    </section>`;
}

function viewPlace() {
  const card = place.items[place.idx];
  const mode = card.kind === 'cloze' ? 'cloze' : 'active';
  const actions = place.revealed
    ? `<div class="grades two">
        <button class="g0" data-act="placeAnswer" data-arg="0">Nicht gewusst</button>
        <button class="g2" data-act="placeAnswer" data-arg="1">Gewusst</button>
      </div>`
    : '<button class="wide" data-act="placeReveal">Aufdecken</button>';

  return `
    <div class="sessbar">
      <button class="link" data-act="home">Abbrechen</button>
      <div class="progress"><i style="width:${(place.idx / place.items.length) * 100}%"></i></div>
      <span>${place.idx + 1}/${place.items.length}</span>
    </div>
    <section class="card study">
      <p class="tag">Einstufung · Stufe ${card.lvl}</p>
      ${promptHtml(card, mode, place.revealed)}
    </section>
    ${actions}`;
}

function viewPlaceResult() {
  const names = { 1: 'Grundlagen', 2: 'Alltag', 3: 'Anspruchsvoll' };
  const rows = place.result.map((r) => `
    <li>
      <span>${names[r.lvl]}</span>
      <strong class="${r.pass ? 'ok' : 'warn'}">${r.known} von ${r.total} · ${r.pass ? 'übersprungen' : 'wird gelernt'}</strong>
    </li>`).join('');
  return `
    <header>
      <p class="eyebrow">Einstufung</p>
      <h1>Dein Stand</h1>
    </header>
    <section class="card">
      <ul class="checks">${rows}</ul>
    </section>
    <section class="card">
      <p>Übersprungene Karten gelten als bekannt. Sie tauchen in den nächsten Wochen einmal zur Kontrolle auf. Was du nicht wusstest, kommt zuerst dran.</p>
      <button class="wide" data-act="home">Los geht's</button>
    </section>`;
}

function viewAdd() {
  const list = S.custom.length
    ? `<ul class="list">${S.custom.slice().reverse().map((c) => `
        <li>
          <div><strong lang="bs">${esc(c.bs)}</strong><span>${esc(c.de)}</span></div>
          <button class="link" data-act="delCustom" data-arg="${esc(c.id)}" aria-label="Karte löschen">Löschen</button>
        </li>`).join('')}</ul>`
    : '<p class="muted">Noch keine eigenen Karten.</p>';

  return `
    <header>
      <p class="eyebrow">Eigene Karten</p>
      <h1>Hinzufügen</h1>
    </header>
    ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
    <section class="card">
      <h2>Einzelne Karte</h2>
      <input id="in-bs" lang="bs" placeholder="Bosnisch" autocomplete="off" autocorrect="off" autocapitalize="sentences" spellcheck="false">
      <input id="in-de" placeholder="Deutsch" autocomplete="off">
      <button class="wide" data-act="addOne">Hinzufügen</button>
    </section>
    <section class="card">
      <h2>Liste einfügen</h2>
      <p class="muted">Eine Karte pro Zeile: bosnischer Satz | deutsche Übersetzung</p>
      <textarea id="in-list" rows="6" placeholder="Gdje je pijaca? | Wo ist der Markt?" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
      <div class="row">
        <button data-act="import">Importieren</button>
        <button class="secondary" data-act="copyPrompt">Vorlage für ChatGPT kopieren</button>
      </div>
    </section>
    <section class="card">
      <h2>Deine Karten (${S.custom.length})</h2>
      ${list}
    </section>`;
}

// --- Wörterliste ---------------------------------------------------------

const STATUS = { neu: 'Neu', lernen: 'In Arbeit', sicher: 'Sicher' };
let wordQuery = '';
let wordStatus = 'all';

function wordEntries() {
  const out = [];
  allCards().forEach((c) => {
    if (c.kind === 'cloze') return;
    let e;
    if (c.kind === 'verb') {
      e = { word: `${c.ipf} / ${c.pf}`, de: c.de, ex: [[c.e1, c.e1de], [c.e2, c.e2de]] };
    } else if (c.w) {
      e = { word: c.w, de: c.wde, ex: [[c.bs, c.de]] };
    } else {
      e = { word: c.bs, de: c.de, ex: [] };   // Redewendungen und eigene Karten
    }
    const st = S.cards[c.id];
    e.status = !st ? 'neu' : st.i >= 14 ? 'sicher' : 'lernen';
    e.topic = TOPICS[c.topic];
    out.push(e);
  });
  return out.sort((a, b) => a.word.localeCompare(b.word, 'hr', { sensitivity: 'base' }));
}

function viewWords() {
  const list = wordEntries();
  const n = (s) => list.filter((e) => e.status === s).length;
  const items = list.map((e) => `
    <li data-s="${esc(fold(`${e.word} ${e.de}`))}" data-st="${e.status}">
      <details>
        <summary>
          <i class="dot ${e.status}" aria-label="${STATUS[e.status]}"></i>
          <span><strong lang="bs">${esc(e.word)}</strong><small>${esc(e.de)}</small></span>
        </summary>
        <div class="detail">
          ${e.ex.length
            ? e.ex.map(([bs, de]) => `<p class="ex" lang="bs">${sayBtn(bs)}<span>${esc(bs)}</span></p><p class="sub">${esc(de)}</p>`).join('')
            : `<p class="ex" lang="bs">${sayBtn(e.word)}<span>Anhören</span></p>`}
          <p class="meta">${esc(e.topic)} · ${STATUS[e.status]}</p>
        </div>
      </details>
    </li>`).join('');

  return `
    <header>
      <p class="eyebrow">Nachschlagen</p>
      <h1>Wörter</h1>
    </header>
    <section class="stats three">
      <div><strong>${n('sicher')}</strong><span>Sicher</span></div>
      <div><strong>${n('lernen')}</strong><span>In Arbeit</span></div>
      <div><strong>${n('neu')}</strong><span>Neu</span></div>
    </section>
    <div class="filters">
      <input id="word-search" type="search" value="${esc(wordQuery)}" placeholder="Suchen, Bosnisch oder Deutsch"
        autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <select id="word-status" aria-label="Lernstand">
        ${[['all', 'Alle'], ['neu', 'Neu'], ['lernen', 'In Arbeit'], ['sicher', 'Sicher']]
          .map(([v, t]) => `<option value="${v}" ${v === wordStatus ? 'selected' : ''}>${t}</option>`).join('')}
      </select>
    </div>
    <p class="muted" id="word-count"></p>
    <ul class="words">${items}</ul>`;
}

// Filtert die fertige Liste direkt, damit das Suchfeld beim Tippen den Fokus behält.
function applyWordFilter() {
  const q = fold(wordQuery);
  let shown = 0;
  document.querySelectorAll('.words li').forEach((li) => {
    const visible = (!q || li.dataset.s.includes(q)) && (wordStatus === 'all' || li.dataset.st === wordStatus);
    li.hidden = !visible;
    if (visible) shown += 1;
  });
  document.getElementById('word-count').textContent = shown === 1 ? '1 Eintrag' : `${shown} Einträge`;
}

function viewMore() {
  const all = allCards();
  const topics = Object.keys(TOPICS).map((key) => {
    const total = all.filter((c) => c.topic === key).length;
    if (!total) return '';
    return `
      <li>
        <label>
          <input type="checkbox" data-topic="${key}" ${S.topics[key] ? '' : 'checked'}>
          <span>${TOPICS[key]}</span>
        </label>
        <strong>${total}</strong>
      </li>`;
  }).join('');

  const flagged = all.filter((c) => S.flags[c.id]);
  const installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const voice = croatianVoice();

  return `
    <header>
      <p class="eyebrow">Einstellungen</p>
      <h1>Mehr</h1>
    </header>
    ${notice ? `<p class="notice">${esc(notice)}</p>` : ''}
    <section class="card">
      <h2>Themen</h2>
      <ul class="checks">${topics}</ul>
    </section>
    <section class="card">
      <h2>Lerntempo</h2>
      <ul class="checks">
        <li>
          <label for="perday"><span>Neue Karten pro Tag</span></label>
          <select id="perday">
            ${[5, 8, 12, 15, 20, 30].map((n) => `<option ${n === S.newPerDay ? 'selected' : ''}>${n}</option>`).join('')}
          </select>
        </li>
        <li>
          <label for="goal"><span>Tagesziel</span></label>
          <select id="goal">
            ${[50, 100, 150, 250, 400].map((n) => `<option value="${n}" ${n === S.goal ? 'selected' : ''}>${n} XP</option>`).join('')}
          </select>
        </li>
        <li>
          <label for="typing"><span>Antworten tippen</span></label>
          <select id="typing">
            ${[['off', 'Nie'], ['cloze', 'Bei Lückensätzen'], ['all', 'Auch ganze Sätze']]
              .map(([v, t]) => `<option value="${v}" ${v === S.typing ? 'selected' : ''}>${t}</option>`).join('')}
          </select>
        </li>
      </ul>
    </section>
    <section class="card">
      <h2>Aussprache</h2>
      <ul class="checks">
        <li>
          <label><input type="checkbox" id="audio" ${S.audio ? 'checked' : ''}><span>Sätze automatisch vorlesen</span></label>
        </li>
        <li><span>Kroatische Stimme</span><strong class="${voice ? 'ok' : 'warn'}">${voice ? esc(voice.name) : 'Nicht gefunden'}</strong></li>
      </ul>
    </section>
    <section class="card">
      <h2>Als falsch markiert (${flagged.length})</h2>
      ${flagged.length
        ? `<p class="muted">Kopiere die Liste und gib sie Claude zum Korrigieren.</p>
           <button class="wide secondary" data-act="copyFlags">Liste kopieren</button>`
        : '<p class="muted">Tippe beim Lernen auf „Stimmt nicht?“, wenn dir eine Karte komisch vorkommt.</p>'}
    </section>
    <section class="card">
      <h2>Sicherung</h2>
      <p class="muted">Fortschritt und eigene Karten liegen nur auf diesem Gerät.</p>
      <div class="row">
        <button class="secondary" data-act="backup">Sicherung kopieren</button>
        <button class="secondary" data-act="restore">Sicherung einspielen</button>
      </div>
      <textarea id="in-backup" rows="3" placeholder="Zum Einspielen die Sicherung hier einfügen" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
    </section>
    <section class="card">
      <h2>App</h2>
      <ul class="checks">
        <li><span>Auf dem Home-Bildschirm</span><strong class="${installed ? 'ok' : 'warn'}">${installed ? 'Ja' : 'Noch nicht'}</strong></li>
        ${S.placed ? '' : '<li><span>Einstufung</span><button class="link" data-act="place">Starten</button></li>'}
      </ul>
      <button class="wide danger" data-act="reset">Fortschritt zurücksetzen</button>
    </section>`;
}

const VIEWS = {
  home: viewHome,
  session: viewSession,
  summary: viewSummary,
  place: viewPlace,
  placeResult: viewPlaceResult,
  add: viewAdd,
  words: viewWords,
  badges: viewBadges,
  more: viewMore,
};

function render() {
  app.innerHTML = VIEWS[view]();
  const focused = view === 'session' || view === 'place' || view === 'summary' || view === 'placeResult';
  tabs.hidden = focused;
  tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.arg === view));
  if (view === 'session') tick();
  if (view === 'words') applyWordFilter();
  window.scrollTo(0, 0);
}

function go(next) {
  notice = '';
  view = next;
  render();
}

// --- Aktionen ------------------------------------------------------------

const ACTIONS = {
  go,
  home: () => go('home'),
  start: (min) => startSession(Number(min)),
  reveal,
  check,
  char(ch) {
    const input = document.getElementById('answer');
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = input.value.slice(0, start) + ch + input.value.slice(end);
    input.focus({ preventScroll: true });
    input.setSelectionRange(start + 1, start + 1);
  },
  rate: (g) => rate(Number(g)),
  say: () => speak(sess.card.bs),
  sayText: (text) => speak(text),
  quit: finishSession,

  flag() {
    const id = sess.card.id;
    if (S.flags[id]) delete S.flags[id];
    else S.flags[id] = true;
    save();
    render();
  },

  bonus() {
    newLeft();
    S.newBonus += 10;
    save();
    render();
  },

  place: startPlacement,
  skipPlace() {
    S.placed = true;
    save();
    render();
  },
  placeReveal() {
    place.revealed = true;
    render();
    if (S.audio) speak(place.items[place.idx].bs);
  },
  placeAnswer(known) {
    place.known[place.items[place.idx].id] = known === '1';
    place.idx += 1;
    place.revealed = false;
    if (place.idx >= place.items.length) finishPlacement();
    else render();
  },

  addOne() {
    const ok = addCustom(document.getElementById('in-bs').value, document.getElementById('in-de').value);
    save();
    notice = ok ? 'Karte hinzugefügt.' : 'Nicht hinzugefügt: Beide Felder ausfüllen, oder die Karte gibt es schon.';
    render();
  },
  import() {
    const res = importText(document.getElementById('in-list').value);
    if (!res) notice = 'Das Feld ist leer.';
    else if (res.error) notice = 'Die Liste konnte nicht gelesen werden.';
    else notice = `${res.added} Karten hinzugefügt${res.skipped ? `, ${res.skipped} Zeilen übersprungen` : ''}.`;
    render();
  },
  async copyPrompt() {
    notice = (await copyText(PROMPT)) ? 'Vorlage kopiert. Füge sie in ChatGPT ein und trage dein Thema ein.' : 'Kopieren hat nicht geklappt.';
    render();
  },
  delCustom(id) {
    S.custom = S.custom.filter((c) => c.id !== id);
    delete S.cards[id];
    delete S.flags[id];
    save();
    render();
  },

  async copyFlags() {
    const lines = allCards().filter((c) => S.flags[c.id]).map((c) => `${c.id}: ${c.bs} | ${c.de}`);
    notice = (await copyText(lines.join('\n'))) ? 'Liste kopiert.' : 'Kopieren hat nicht geklappt.';
    render();
  },
  async backup() {
    notice = (await copyText(JSON.stringify(S))) ? 'Sicherung kopiert. Bewahre sie zum Beispiel in den Notizen auf.' : 'Kopieren hat nicht geklappt.';
    render();
  },
  restore() {
    try {
      const data = JSON.parse(document.getElementById('in-backup').value);
      if (!data || typeof data.cards !== 'object' || !Array.isArray(data.custom)) throw new Error('format');
      if (!confirm('Den jetzigen Fortschritt durch die Sicherung ersetzen?')) return;
      S = normalize(data);
      save();
      notice = 'Sicherung eingespielt.';
    } catch {
      notice = 'Das ist keine gültige Sicherung.';
    }
    render();
  },
  reset() {
    if (!confirm('Den gesamten Lernfortschritt löschen, auch XP und Abzeichen? Eigene Karten bleiben erhalten.')) return;
    S.xp = 0;
    S.days = {};
    S.badges = {};
    S.stats = structuredClone(DEFAULTS.stats);
    S.cards = {};
    S.prio = {};
    S.newDay = null;
    S.placed = false;
    S.streak = 0;
    S.lastDay = null;
    save();
    notice = 'Fortschritt zurückgesetzt.';
    render();
  },
};

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-act]');
  if (!el) return;
  const action = ACTIONS[el.dataset.act];
  if (action) action(el.dataset.arg);
});

document.addEventListener('change', (event) => {
  const el = event.target;
  if (el.dataset.topic) {
    if (el.checked) delete S.topics[el.dataset.topic];
    else S.topics[el.dataset.topic] = true;
    save();
  } else if (el.id === 'audio') {
    S.audio = el.checked;
    save();
  } else if (el.id === 'perday') {
    S.newPerDay = Number(el.value);
    save();
  } else if (el.id === 'typing') {
    S.typing = el.value;
    save();
  } else if (el.id === 'goal') {
    S.goal = Number(el.value);
    save();
  } else if (el.id === 'word-status') {
    wordStatus = el.value;
    applyWordFilter();
  }
});

document.addEventListener('input', (event) => {
  if (event.target.id === 'word-search') {
    wordQuery = event.target.value;
    applyWordFilter();
  }
});

// Enter im Antwortfeld prüft die Eingabe.
document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.target.id === 'answer') {
    event.preventDefault();
    check();
  }
});

// Die Sonderzeichen-Tasten sollen dem Antwortfeld nicht den Fokus nehmen,
// sonst klappt die Tastatur zu.
document.addEventListener('mousedown', (event) => {
  if (event.target.closest('.chars')) event.preventDefault();
});

if ('speechSynthesis' in window && speechSynthesis.addEventListener) {
  // Stimmen laden auf iOS verzögert; die Anzeige unter „Mehr“ danach auffrischen.
  speechSynthesis.addEventListener('voiceschanged', () => { if (view === 'more') render(); });
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

render();
