import { db, onBlocked } from './db.js';
import { todayKey, addDays, fromKey, isScheduled, describeFrequency } from './dates.js';
import { computeStats, targetOf } from './stats.js';
import { enableSwipe, enablePullToRefresh } from './gestures.js';
import {
  pointsFor, totalPoints, indexByDate, dayState, overallStreak,
  MILESTONES, newMilestones, lastSummarySunday, weekSummary, quoteOfDay,
} from './gamification.js';

const APP_VERSION = '1.2.1';

// ---------- Alerte visible : jamais de plantage silencieux ----------
function showNotice(icon, title, text, detail = '') {
  document.querySelector('#notice-icon').textContent = icon;
  document.querySelector('#notice-title').textContent = title;
  document.querySelector('#notice-text').textContent = text;
  const d = document.querySelector('#notice-detail');
  d.textContent = detail;
  d.hidden = !detail;
  document.querySelector('#app-notice').hidden = false;
}
function hideNotice() { document.querySelector('#app-notice').hidden = true; }

document.querySelector('#notice-reload').addEventListener('click', () => location.reload());

onBlocked((blocked) => {
  if (blocked) {
    showNotice('🔄', 'Mise à jour en attente',
      "Une ancienne version d'Habitudes est encore ouverte (application installée ou onglet Chrome). " +
      "Fermez-la : bouton des applications récentes, puis balayez-la. L'app reprendra ici automatiquement.");
  } else hideNotice();
});

function reportError(err) {
  if (!err || err.name === 'AbortError') return; // transitions interrompues : sans gravité
  console.error(err);
  showNotice('⚠️', 'Un problème est survenu',
    "Touchez « Recharger ». Si le problème revient, envoyez une capture d'écran de ce message.",
    `${err.name || 'Erreur'} : ${err.message || err}\nVersion ${APP_VERSION}`);
}
window.addEventListener('error', (e) => reportError(e.error || new Error(e.message)));
window.addEventListener('unhandledrejection', (e) => reportError(e.reason));


const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const fmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
const fmtWeekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });
const fmtShort = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

const RING = 2 * Math.PI * 19; // circonférence de l'anneau de progression
const VIEWS = ['today', 'stats', 'profile', 'settings']; // ordre des onglets (sens des glissements)

const state = {
  view: 'today',
  date: todayKey(),
  today: todayKey(),
  habits: [],
  counts: new Map(), // habitId -> nombre, pour state.date
  settings: { haptics: true, badges: [], lastSummary: null },
  overall: { current: 0, longest: 0, perfectDays: 0 },
  byDate: new Map(), // date -> Map(habitId -> count), toutes dates
  perfectShown: null, // date dont le 🔥 est déjà affiché (pour n'animer qu'à l'apparition)
  editing: null,
  anim: null, // { id, prevCount, completed } : animation à jouer au prochain rendu
  installPrompt: null,
};

// ---------- Retour haptique ----------
function haptic(pattern = 12) {
  if (state.settings.haptics && 'vibrate' in navigator) {
    try { navigator.vibrate(pattern); } catch { /* ignoré */ }
  }
}

// ---------- Données ----------
async function loadHabits() {
  const habits = await db.getHabits();
  state.habits = habits.sort((a, b) => (a.order ?? a.createdAtTs ?? 0) - (b.order ?? b.createdAtTs ?? 0));
}

// ---------- Vue Aujourd'hui ----------
// Recalcule la série globale à partir de tout l'historique
async function refreshOverall() {
  const entries = await db.getAllEntries();
  state.byDate = indexByDate(entries);
  state.overall = overallStreak(state.habits, state.byDate, state.today);
  return entries;
}

async function renderToday() {
  const { date, today } = state;
  await refreshOverall();
  state.counts = state.byDate.get(date) || new Map();

  const d = fromKey(date);
  let label;
  if (date === today) label = "Aujourd'hui";
  else if (date === addDays(today, -1)) label = 'Hier';
  else label = cap(fmtWeekday.format(d));
  $('#date-label').textContent = label;
  $('#date-sub').textContent = date === today || date === addDays(today, -1) ? cap(fmtLong.format(d)) : fmtDay.format(d);
  $('#next-day').disabled = date >= today;
  $('#back-today').hidden = date === today;

  // 🔥 à côté de la date quand toutes les habitudes du jour sont terminées
  const perfect = dayState(state.habits, state.byDate, date).state === 'perfect';
  const fire = $('#date-fire');
  fire.hidden = !perfect;
  fire.classList.toggle('pop', perfect && state.perfectShown !== date && !!state.anim);
  state.perfectShown = perfect ? date : null;

  // Série globale, bien visible
  const n = state.overall.current;
  $('#streak-count').textContent = n;
  $('#streak-label').textContent = n > 1 ? "jours parfaits d'affilée" : "jour parfait d'affilée";
  $('#streak-pill').classList.toggle('cold', n === 0);
  const next = MILESTONES.find((m) => m.days > n);
  $('#streak-pill').title = next ? `Prochain badge à ${next.days} jours` : 'Tous les badges obtenus !';

  // Citation du jour (change chaque jour, 30 en rotation)
  const q = quoteOfDay(date);
  $('#quote-text').textContent = `« ${q.text} »`;
  $('#quote-author').textContent = `— ${q.author}`;

  const list = state.habits.filter((h) => isScheduled(h, date));
  const doneCount = list.filter((h) => (state.counts.get(h.id) || 0) >= targetOf(h)).length;
  $('#progress-text').textContent = `${doneCount} / ${list.length}`;
  $('#progress-fill').style.width = list.length ? `${(doneCount / list.length) * 100}%` : '0';

  $('#empty-today').hidden = list.length > 0;
  $('#swipe-hint').hidden = list.length === 0;
  const ul = $('#habit-list');
  ul.innerHTML = list.map(habitItem).join('');

  // Micro-animation : l'anneau repart de sa valeur précédente vers la nouvelle
  const anim = state.anim;
  state.anim = null;
  if (anim && !reducedMotion()) {
    const h = list.find((x) => x.id === anim.id);
    const prog = ul.querySelector(`[data-id="${CSS.escape(anim.id)}"] .prog`);
    if (h && prog) {
      prog.style.strokeDashoffset = RING * (1 - Math.min(anim.prevCount, targetOf(h)) / targetOf(h));
      prog.getBoundingClientRect();
      requestAnimationFrame(() => { prog.style.strokeDashoffset = ''; });
    }
  }
}

function habitItem(h) {
  const target = targetOf(h);
  const c = Math.min(state.counts.get(h.id) || 0, target);
  const done = c >= target;
  const p = c / target;
  const anim = state.anim && state.anim.id === h.id ? state.anim : null;
  const increased = anim && c > anim.prevCount;
  const justDone = anim && anim.completed && done;

  const cls = ['habit-item', done && 'done', justDone && 'pop', increased && 'bumped'].filter(Boolean).join(' ');
  const meta = [];
  if (h.target) meta.push(`<span>${esc(h.target)}</span>`);
  if (target > 1) meta.push(`<span class="${increased ? 'bump' : ''}">${c} / ${target}</span>`);
  else if (!h.target) meta.push(`<span>${done ? 'Fait' : 'À faire'}</span>`);
  if (h.reminder) meta.push(`<span class="bell">${esc(h.reminder)}</span>`);

  const action = done ? 'Annuler' : target > 1 ? 'Ajouter 1 à' : 'Valider';
  const burst = justDone ? `<span class="burst" aria-hidden="true">${Array.from({ length: 8 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</span>` : '';
  let plusOne = '';
  if (justDone && anim.points) plusOne = `<span class="plus-one pts-float" aria-hidden="true">+${anim.points} pts</span>`;
  else if (increased && !done) plusOne = '<span class="plus-one" aria-hidden="true">+1</span>';

  return `
    <li class="${cls}" data-id="${esc(h.id)}">
      <div class="swipe-done" aria-hidden="true">
        <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span>Terminé</span>
      </div>
      <div class="swipe-actions">
        <button data-action="edit" tabindex="-1">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/></svg>Modifier
        </button>
        <button data-action="delete" class="del" tabindex="-1">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>Supprimer
        </button>
      </div>
      <div class="habit">
        <button class="check" data-action="tap" aria-label="${action} « ${esc(h.name)} »" aria-pressed="${done}">
          <svg viewBox="0 0 44 44" aria-hidden="true">
            <circle class="track" cx="22" cy="22" r="19"/>
            <circle class="prog" cx="22" cy="22" r="19" stroke-dasharray="${RING}" stroke-dashoffset="${RING * (1 - p)}"/>
            <path class="tick" d="M14 22.5l5.5 5.5L30.5 17"/>
          </svg>
          ${target > 1 && !done ? `<span class="count${increased ? ' bump' : ''}">${c}</span>` : ''}
          ${burst}
        </button>
        ${plusOne}
        <div class="habit-body" data-action="edit" role="button" tabindex="0" aria-label="Modifier « ${esc(h.name)} »">
          <div class="habit-name">${esc(h.name)}</div>
          <div class="habit-meta">${meta.join('')}</div>
        </div>
        ${target > 1 && c > 0 ? `<button class="minus" data-action="minus" aria-label="Retirer 1 à « ${esc(h.name)} »">−</button>` : ''}
      </div>
    </li>`;
}

async function setCount(habit, next) {
  const target = targetOf(habit);
  const prev = Math.min(state.counts.get(habit.id) || 0, target);
  next = Math.max(0, Math.min(target, next));
  const completed = next >= target && prev < target;
  // Les points sont fixés au moment où l'habitude est terminée : décocher puis recocher ne les cumule pas.
  const points = next >= target ? (completed ? pointsFor(state.date, state.today) : (await entryPoints(habit.id, state.date))) : 0;
  await db.setEntry(habit.id, state.date, next, points);
  if (completed) haptic([14, 60, 22]); // petite double vibration « réussite »
  else if (next > prev) haptic(8);
  state.anim = { id: habit.id, prevCount: prev, completed, points: completed ? points : 0 };
  await renderToday();
  if (completed && points) toast(`+${points} points${points === 5 ? ' (rattrapage)' : ''}`);
  if (state.date === state.today) scheduleReminders();
  await checkMilestones();
}

async function entryPoints(habitId, date) {
  const all = await db.getEntriesByDate(date);
  return all.find((e) => e.habitId === habitId)?.points ?? 0;
}

async function onListClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.closest('.habit-item').dataset.id;
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return;

  switch (el.dataset.action) {
    case 'edit': return openForm(habit);
    case 'delete': return deleteHabit(habit, el.closest('.habit-item'));
    case 'minus': return setCount(habit, (state.counts.get(id) || 0) - 1);
    default: {
      const c = state.counts.get(id) || 0;
      return setCount(habit, c >= targetOf(habit) ? 0 : c + 1);
    }
  }
}

// Balayage vers la droite : valide entièrement l'habitude
async function completeFromSwipe(id) {
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return;
  await new Promise((r) => setTimeout(r, 220)); // laisse la ligne revenir en place
  await setCount(habit, targetOf(habit));
}

// ---------- Vue Stats ----------
async function renderStats() {
  const today = state.today;
  const all = await db.getAllEntries();
  const byHabit = new Map();
  for (const e of all) {
    if (!byHabit.has(e.habitId)) byHabit.set(e.habitId, new Map());
    byHabit.get(e.habitId).set(e.date, e.count);
  }

  $('#empty-stats').hidden = state.habits.length > 0;
  $('#stats-list').innerHTML = state.habits.map((h) => {
    const s = computeStats(h, byHabit.get(h.id) || new Map(), today);
    const lead = (fromKey(s.heatmap[0].key).getDay() + 6) % 7; // la grille commence un lundi
    const labels = { done: 'Terminé', partial: 'Partiel', missed: 'Manqué', off: 'Non prévu', none: '—', pending: 'En cours' };
    const cells = [
      ...Array.from({ length: lead }, () => '<div class="cell blank"></div>'),
      ...s.heatmap.map((d) => {
        const extra = d.status === 'partial' ? ` (${d.count}/${targetOf(h)})` : '';
        return `<div class="cell ${d.status}${d.key === today ? ' today' : ''}" title="${esc(fmtShort.format(fromKey(d.key)))} — ${labels[d.status]}${extra}">${fromKey(d.key).getDate()}</div>`;
      }),
    ].join('');

    return `
      <article class="stat-card">
        <h2>${esc(h.name)}</h2>
        <p class="sched">${esc(describeFrequency(h))}${h.target ? ' · ' + esc(h.target) : ''}</p>
        <div class="tiles">
          <div class="tile ${s.current > 0 ? 'hot' : ''}"><b>${s.current}<small> j</small></b><span>Série actuelle</span></div>
          <div class="tile"><b>${s.longest}<small> j</small></b><span>Record</span></div>
          <div class="tile"><b>${s.rate === null ? '–' : s.rate}<small>${s.rate === null ? '' : ' %'}</small></b><span>Réussite</span></div>
        </div>
        <div class="heat-head"><span>L</span><span>M</span><span>M</span><span>J</span><span>V</span><span>S</span><span>D</span></div>
        <div class="heatmap" role="img" aria-label="30 derniers jours de « ${esc(h.name)} »">${cells}</div>
        <div class="legend">
          <span><i style="background:var(--green)"></i>Terminé</span>
          <span><i style="background:var(--green-light)"></i>Partiel</span>
          <span><i style="background:var(--gray)"></i>Manqué</span>
          <span><i style="border:1.5px dashed var(--line)"></i>Non prévu</span>
        </div>
      </article>`;
  }).join('');
}

// ---------- Vue Profil ----------
async function renderProfile() {
  const entries = await refreshOverall();
  const { current, longest, perfectDays } = state.overall;
  $('#pf-points').textContent = totalPoints(state.habits, entries).toLocaleString('fr-FR');
  $('#pf-streak').textContent = current;
  $('#pf-best').textContent = longest;
  $('#pf-perfect').textContent = perfectDays;

  const earned = new Map(state.settings.badges.map((b) => [b.days, b]));
  $('#badge-count').textContent = `${earned.size} / ${MILESTONES.length}`;
  $('#badges').innerHTML = MILESTONES.map((m) => {
    const b = earned.get(m.days);
    const sub = b
      ? `Obtenu le ${fmtDay.format(fromKey(b.earnedAt))}`
      : `${Math.min(current, m.days)} / ${m.days} jours`;
    const progress = b ? 100 : Math.round((Math.min(current, m.days) / m.days) * 100);
    return `
      <div class="badge ${b ? 'earned' : 'locked'}" title="${esc(m.text)}">
        <div class="badge-icon" style="--p:${progress}"><span>${m.icon}</span></div>
        <b>${esc(m.name)}</b>
        <small>${esc(sub)}</small>
      </div>`;
  }).join('');
}

// ---------- Paliers de série : badge + célébration ----------
const celebrateDlg = $('#celebrate');
const summaryDlg = $('#summary');
let celebrationQueue = [];

async function checkMilestones({ silent = false } = {}) {
  const fresh = newMilestones(state.overall.current, state.settings.badges);
  if (!fresh.length) return;
  const earnedAt = state.today;
  state.settings.badges = [...state.settings.badges, ...fresh.map((m) => ({ days: m.days, earnedAt }))];
  await db.setSetting('badges', state.settings.badges);
  if (silent) return;
  // Plusieurs paliers d'un coup (import d'un historique) : on fête le plus élevé
  celebrationQueue.push(fresh[fresh.length - 1]);
  if (!celebrateDlg.open) showNextCelebration();
}

function showNextCelebration() {
  const m = celebrationQueue.shift();
  if (!m) { maybeShowSummary(); return; }
  if (sheet.open) sheet.close();
  $('#cel-icon').textContent = m.icon;
  $('#cel-title').textContent = m.name;
  $('#cel-text').textContent = `${m.text} ! Votre badge vous attend dans votre profil.`;
  launchConfetti();
  celebrateDlg.showModal();
  haptic([30, 60, 30, 60, 120]);
}

function launchConfetti() {
  const box = $('#confetti');
  if (reducedMotion()) { box.innerHTML = ''; return; }
  const colors = ['#4caf85', '#7cc0ea', '#4a8fc8', '#f6c453', '#a9dcc3', '#f29e7d'];
  box.innerHTML = Array.from({ length: 70 }, () => {
    const x = Math.random() * 100;
    const drift = (Math.random() - 0.5) * 160;
    const delay = Math.random() * 0.6;
    const dur = 1.8 + Math.random() * 1.4;
    const rot = Math.round(Math.random() * 720 - 360);
    const c = colors[Math.floor(Math.random() * colors.length)];
    const round = Math.random() < 0.3 ? 'border-radius:50%;' : '';
    return `<i style="left:${x}%;--drift:${drift}px;--rot:${rot}deg;background:${c};${round}animation-delay:${delay}s;animation-duration:${dur}s"></i>`;
  }).join('');
}

// ---------- Bilan hebdomadaire ----------
async function maybeShowSummary() {
  if (celebrateDlg.open || summaryDlg.open || sheet.open) return;
  const sunday = lastSummarySunday();
  if (state.settings.lastSummary && state.settings.lastSummary >= sunday) return;
  const entries = await db.getAllEntries();
  const sum = weekSummary(state.habits, entries, addDays(sunday, -6), sunday);
  if (!sum.scheduled) return; // aucune habitude prévue cette semaine-là : rien à résumer
  state.settings.lastSummary = sunday;
  await db.setSetting('lastSummary', sunday);
  showSummary(sum, 'Bilan de la semaine');
}

async function showCurrentWeekSummary() {
  const today = state.today;
  const monday = addDays(today, -((fromKey(today).getDay() + 6) % 7));
  const sum = weekSummary(state.habits, await db.getAllEntries(), monday, today);
  showSummary(sum, monday === today ? 'Semaine en cours (1er jour)' : 'Semaine en cours');
}

function showSummary(sum, kicker) {
  const from = fromKey(sum.mondayKey);
  const to = fromKey(sum.endKey);
  $('#sum-kicker').textContent = kicker;
  $('#sum-title').textContent = `Du ${fmtDay.format(from)} au ${fmtDay.format(to)}`;
  $('#sum-completed').textContent = `${sum.completed}`;
  $('#sum-rate').textContent = `${sum.rate} %`;
  $('#sum-best').textContent = `${sum.bestRun} j`;
  $('#sum-points').textContent = `${sum.points}`;
  $('#sum-top').textContent = sum.top ? `🏆 Habitude la plus régulière : ${sum.top.name} (${sum.top.n} fois)` : '';
  $('#sum-top').hidden = !sum.top;
  $('#sum-message').textContent = sum.message;
  summaryDlg.showModal();
}

// ---------- Vue Réglages ----------
async function renderSettings() {
  const vibrate = 'vibrate' in navigator;
  const sw = $('#set-haptics');
  sw.checked = vibrate && state.settings.haptics;
  sw.disabled = !vibrate;
  $('#haptics-status').textContent = vibrate
    ? 'Petite vibration quand vous validez une habitude'
    : "Non prises en charge par ce navigateur (iPhone notamment)";

  let status = 'Non prises en charge par ce navigateur';
  if ('Notification' in window) {
    status = { granted: 'Notifications activées', denied: 'Bloquées : autorisez-les dans les réglages du navigateur', default: 'Autorisez les notifications pour recevoir vos rappels' }[Notification.permission];
  }
  $('#notif-status').textContent = status;
  $('#notif-btn').hidden = !('Notification' in window) || Notification.permission !== 'default';
  $('#install-btn').hidden = !state.installPrompt;

  const entries = await db.getAllEntries();
  const n = state.habits.length;
  $('#app-info').textContent = `Version ${APP_VERSION} · ${n} habitude${n > 1 ? 's' : ''} · ${entries.length} jour${entries.length > 1 ? 's' : ''} enregistré${entries.length > 1 ? 's' : ''}`;
}

async function exportData() {
  const data = {
    app: 'habitudes',
    format: 1,
    exportedAt: new Date().toISOString(),
    habits: await db.getHabits(),
    entries: await db.getAllEntries(),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `habitudes-${todayKey()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Sauvegarde exportée');
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    const habits = Array.isArray(data.habits) ? data.habits : null;
    const entries = Array.isArray(data.entries) ? data.entries : null;
    const ok = habits && entries
      && habits.every((h) => h && typeof h.id === 'string' && typeof h.name === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.createdAt))
      && entries.every((e) => e && typeof e.habitId === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && Number.isFinite(e.count));
    if (!ok) throw new Error('format');
    if (!confirm(`Importer ${habits.length} habitude(s) et ${entries.length} jour(s) ? Les données actuelles seront remplacées.`)) return;
    await db.replaceAll(habits, entries);
    await resetGamification();
    await loadHabits();
    await refreshOverall();
    await checkMilestones({ silent: true }); // badges recalculés d'après l'historique importé
    await renderSettings();
    scheduleReminders();
    toast('Sauvegarde importée');
  } catch {
    toast("Fichier invalide : ce n'est pas une sauvegarde Habitudes");
  }
}

async function resetGamification() {
  state.settings.badges = [];
  state.settings.lastSummary = null;
  await db.setSetting('badges', []);
  await db.setSetting('lastSummary', null);
}

async function resetAll() {
  if (!confirm('Effacer toutes les habitudes et tout l’historique ? Cette action est définitive.')) return;
  await db.replaceAll([], []);
  await resetGamification();
  await loadHabits();
  await renderSettings();
  scheduleReminders();
  toast('Toutes les données ont été effacées');
}

// ---------- Navigation entre les pages ----------
function renderView(view) {
  if (view === 'today') return renderToday();
  if (view === 'stats') return renderStats();
  if (view === 'profile') return renderProfile();
  return renderSettings();
}

async function showView(view) {
  state.view = view;
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== view;
  $('#add-btn').hidden = view !== 'today';
  document.querySelectorAll('.tab').forEach((t) => {
    const active = t.dataset.view === view;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  await renderView(view);
}

// Glisse vers la gauche pour avancer (onglet à droite), vers la droite pour revenir.
async function setView(view) {
  if (view === state.view) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  swipe?.close();
  const dir = VIEWS.indexOf(view) > VIEWS.indexOf(state.view) ? 'forward' : 'back';
  haptic(5);

  if (document.startViewTransition && !reducedMotion()) {
    document.documentElement.dataset.dir = dir;
    const t = document.startViewTransition(() => showView(view));
    await t.finished.catch(() => {});
    delete document.documentElement.dataset.dir;
  } else {
    await showView(view);
    slideIn($(`#view-${view} .topbar`).parentElement, dir);
  }
}

// Animation de repli (navigateurs sans View Transitions) et changement de jour
function slideIn(el, dir) {
  if (reducedMotion()) return;
  el.classList.remove('slide-forward', 'slide-back');
  void el.offsetWidth;
  el.classList.add(dir === 'forward' ? 'slide-forward' : 'slide-back');
}

async function goToDate(key) {
  if (key > state.today || key === state.date) return;
  const dir = key > state.date ? 'forward' : 'back';
  swipe?.close();
  state.date = key;
  await renderToday();
  slideIn($('#today-content'), dir);
}

// ---------- Formulaire ----------
const sheet = $('#habit-sheet');
const form = $('#habit-form');

function openForm(habit = null) {
  swipe?.close();
  state.editing = habit;
  form.reset();
  $('#form-error').hidden = true;
  $('#sheet-title').textContent = habit ? "Modifier l'habitude" : 'Nouvelle habitude';
  $('#delete-btn').hidden = !habit;

  if (habit) {
    form.name.value = habit.name;
    form.description.value = habit.description || '';
    form.target.value = habit.target || '';
    form.targetCount.value = targetOf(habit);
    form.reminder.value = habit.reminder || '';
    form.querySelector(`input[name="frequency"][value="${habit.frequency}"]`).checked = true;
    form.querySelectorAll('input[name="days"]').forEach((cb) => { cb.checked = (habit.days || []).includes(Number(cb.value)); });
  }
  syncDaysPicker();
  sheet.showModal();
  if (!habit) setTimeout(() => form.name.focus(), 320);
}

function syncDaysPicker() {
  $('#days-picker').hidden = form.frequency.value !== 'custom';
}

function showError(msg) {
  const el = $('#form-error');
  el.textContent = msg;
  el.hidden = false;
  haptic([10, 40, 10]);
}

async function onSubmit(e) {
  e.preventDefault();
  const name = form.name.value.trim();
  const frequency = form.frequency.value;
  const days = [...form.querySelectorAll('input[name="days"]:checked')].map((cb) => Number(cb.value));
  const targetCount = Math.min(99, Math.max(1, parseInt(form.targetCount.value, 10) || 1));

  if (!name) { form.name.focus(); return showError('Donnez un nom à votre habitude.'); }
  if (frequency === 'custom' && days.length === 0) return showError('Choisissez au moins un jour.');

  const prev = state.editing;
  const habit = {
    ...(prev || {}),
    id: prev?.id || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
    name,
    description: form.description.value.trim(),
    target: form.target.value.trim(),
    targetCount,
    frequency,
    days: frequency === 'custom' ? days : [],
    reminder: form.reminder.value || null,
    // Une nouvelle habitude démarre le jour affiché (permet de saisir des jours passés).
    createdAt: prev?.createdAt || (state.date < state.today ? state.date : state.today),
    createdAtTs: prev?.createdAtTs || Date.now(),
  };

  await db.putHabit(habit);
  sheet.close();
  await loadHabits();
  await renderView(state.view);
  toast(prev ? 'Habitude mise à jour' : 'Habitude ajoutée');

  if (habit.reminder) await ensureNotificationPermission();
  scheduleReminders();
}

async function deleteHabit(habit, li = null) {
  if (!confirm(`Supprimer « ${habit.name} » et tout son historique ?`)) {
    swipe?.close();
    return;
  }
  if (sheet.open) sheet.close();
  if (li && !reducedMotion()) {
    // La ligne glisse hors de l'écran puis se replie
    li.style.height = `${li.offsetHeight}px`;
    li.classList.add('removing');
    void li.offsetWidth;
    li.style.height = '0px';
    await new Promise((r) => setTimeout(r, 320));
  }
  await db.deleteHabit(habit.id);
  haptic(10);
  await loadHabits();
  await renderView(state.view);
  toast('Habitude supprimée');
  scheduleReminders();
}

// ---------- Toast ----------
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

// ---------- Rappels ----------
// Les rappels se déclenchent tant que l'application est ouverte (au premier plan ou en arrière-plan).
// Des rappels garantis app fermée demanderaient un serveur Web Push.
let reminderTimers = [];

async function ensureNotificationPermission() {
  if (!('Notification' in window)) {
    toast('Notifications non prises en charge ici');
    return false;
  }
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission !== 'granted') toast('Rappels désactivés : notifications refusées');
  return Notification.permission === 'granted';
}

async function scheduleReminders() {
  reminderTimers.forEach(clearTimeout);
  reminderTimers = [];
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const today = todayKey();
  const entries = await db.getEntriesByDate(today);
  const counts = new Map(entries.map((e) => [e.habitId, e.count]));
  const now = Date.now();

  for (const h of state.habits) {
    if (!h.reminder || !isScheduled(h, today)) continue;
    if ((counts.get(h.id) || 0) >= targetOf(h)) continue;
    const [hh, mm] = h.reminder.split(':').map(Number);
    const at = new Date();
    at.setHours(hh, mm, 0, 0);
    const delay = at.getTime() - now;
    if (delay > 0) reminderTimers.push(setTimeout(() => notify(h.id), delay));
  }
}

// Dimanche 18 h : bilan de la semaine (si l'app est ouverte), avec notification si autorisée
let summaryTimer;
function scheduleWeeklySummary() {
  clearTimeout(summaryTimer);
  const now = new Date();
  if (now.getDay() !== 0 || now.getHours() >= 18) return;
  const at = new Date(now);
  at.setHours(18, 0, 0, 0);
  summaryTimer = setTimeout(async () => {
    await maybeShowSummary();
    if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
      const reg = await navigator.serviceWorker?.getRegistration();
      const opts = { body: 'Votre bilan de la semaine est prêt. Venez voir vos progrès !', icon: 'icons/icon-192.png', tag: 'weekly-summary' };
      if (reg) reg.showNotification('Bilan de la semaine 📊', opts); else new Notification('Bilan de la semaine 📊', opts);
    }
  }, at - now);
}

async function notify(habitId) {
  const h = state.habits.find((x) => x.id === habitId);
  if (!h) return;
  const entries = await db.getEntriesByDate(todayKey());
  const c = entries.find((e) => e.habitId === habitId)?.count || 0;
  if (c >= targetOf(h)) return;

  const title = `Rappel : ${h.name}`;
  const options = {
    body: h.target ? `Objectif : ${h.target}` : "N'oubliez pas votre habitude du jour.",
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: `habit-${h.id}`,
  };
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) reg.showNotification(title, options);
  else new Notification(title, options);
}

// ---------- Actualisation ----------
async function refresh() {
  const now = todayKey();
  if (now !== state.today) {
    if (state.date === state.today) state.date = now;
    state.today = now;
  }
  await loadHabits();
  await renderView(state.view);
  scheduleReminders();
}

function checkDayChange() {
  if (todayKey() !== state.today) refresh().then(() => checkMilestones());
  scheduleWeeklySummary();
  maybeShowSummary();
}

// ---------- Démarrage ----------
let swipe = null;

async function init() {
  state.settings = { ...state.settings, ...(await db.getSettings()) };

  const list = $('#habit-list');
  list.addEventListener('click', onListClick);
  list.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.habit-body')) { e.preventDefault(); onListClick(e); }
  });
  swipe = enableSwipe(list, { onComplete: completeFromSwipe, haptic });

  enablePullToRefresh({
    area: $('#view-today'),
    content: $('#today-content'),
    indicator: $('#ptr'),
    onRefresh: refresh,
    haptic,
    canStart: () => state.view === 'today' && !sheet.open,
  });

  $('#prev-day').addEventListener('click', () => goToDate(addDays(state.date, -1)));
  $('#next-day').addEventListener('click', () => goToDate(addDays(state.date, 1)));
  $('#back-today').addEventListener('click', () => goToDate(state.today));
  $('#add-btn').addEventListener('click', () => openForm());
  $('#streak-pill').addEventListener('click', () => setView('profile'));
  $('#summary-btn').addEventListener('click', showCurrentWeekSummary);
  $('#cel-close').addEventListener('click', () => celebrateDlg.close());
  celebrateDlg.addEventListener('close', () => { $('#confetti').innerHTML = ''; setTimeout(showNextCelebration, 250); });
  $('#sum-close').addEventListener('click', () => summaryDlg.close());
  summaryDlg.addEventListener('click', (e) => { if (e.target === summaryDlg) summaryDlg.close(); });
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  form.addEventListener('submit', onSubmit);
  form.addEventListener('change', (e) => { if (e.target.name === 'frequency') syncDaysPicker(); });
  form.querySelector('[data-close]').addEventListener('click', () => sheet.close());
  $('#delete-btn').addEventListener('click', () => state.editing && deleteHabit(state.editing));
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

  // Réglages
  $('#set-haptics').addEventListener('change', async (e) => {
    state.settings.haptics = e.target.checked;
    await db.setSetting('haptics', e.target.checked);
    haptic(15);
  });
  $('#notif-btn').addEventListener('click', async () => {
    await ensureNotificationPermission();
    renderSettings();
    scheduleReminders();
  });
  $('#export-btn').addEventListener('click', exportData);
  $('#import-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) importData(file);
  });
  $('#reset-btn').addEventListener('click', resetAll);
  $('#install-btn').addEventListener('click', async () => {
    if (!state.installPrompt) return;
    state.installPrompt.prompt();
    await state.installPrompt.userChoice;
    state.installPrompt = null;
    renderSettings();
  });
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.installPrompt = e;
    if (state.view === 'settings') renderSettings();
  });

  // Flèches du clavier pour changer de jour (sur ordinateur)
  document.addEventListener('keydown', (e) => {
    if (sheet.open || celebrateDlg.open || summaryDlg.open || state.view !== 'today' || e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowLeft') goToDate(addDays(state.date, -1));
    if (e.key === 'ArrowRight') goToDate(addDays(state.date, 1));
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    checkDayChange();
    // Une app installée reprise depuis l'arrière-plan ne recharge pas la page : on vérifie les mises à jour ici.
    navigator.serviceWorker?.getRegistration().then((reg) => reg?.update()).catch(() => {});
  });
  setInterval(checkDayChange, 60_000);

  await loadHabits();
  await showView('today');
  scheduleReminders();
  scheduleWeeklySummary();
  await checkMilestones();
  if (!celebrateDlg.open) maybeShowSummary();

  if ('serviceWorker' in navigator) {
    // Une nouvelle version vient de prendre le relais : on recharge une fois pour l'utiliser.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded || sheet.open) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker non enregistré :', err));
  }
}

// Filet de sécurité : si le démarrage n'aboutit pas, on le dit au lieu de rester figé.
const startTimer = setTimeout(() => {
  if (document.querySelector('#app-notice').hidden) {
    showNotice('⏳', 'Le démarrage prend du temps',
      "Fermez les autres fenêtres d'Habitudes (applications récentes), puis touchez « Recharger ».");
  }
}, 10000);
init().then(() => clearTimeout(startTimer), (err) => { clearTimeout(startTimer); reportError(err); });
