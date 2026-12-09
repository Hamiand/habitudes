import { db } from './db.js';
import { todayKey, addDays, fromKey, isScheduled, describeFrequency } from './dates.js';
import { computeStats, targetOf } from './stats.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const fmtLong = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtDay = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });
const fmtWeekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });
const fmtShort = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

const RING = 2 * Math.PI * 19; // circonférence de l'anneau de progression

const state = {
  view: 'today',
  date: todayKey(),
  today: todayKey(),
  habits: [],
  counts: new Map(), // habitId -> nombre, pour state.date
  editing: null,
  lastCompleted: null,
};

// ---------- Données ----------
async function loadHabits() {
  const habits = await db.getHabits();
  state.habits = habits.sort((a, b) => (a.order ?? a.createdAtTs) - (b.order ?? b.createdAtTs));
}

// ---------- Vue Aujourd'hui ----------
async function renderToday() {
  const { date, today } = state;
  const entries = await db.getEntriesByDate(date);
  state.counts = new Map(entries.map((e) => [e.habitId, e.count]));

  // En-tête
  const d = fromKey(date);
  let label;
  if (date === today) label = "Aujourd'hui";
  else if (date === addDays(today, -1)) label = 'Hier';
  else label = cap(fmtWeekday.format(d));
  $('#date-label').textContent = label;
  $('#date-sub').textContent = date === today || date === addDays(today, -1) ? cap(fmtLong.format(d)) : fmtDay.format(d);
  $('#next-day').disabled = date >= today;
  $('#back-today').hidden = date === today;

  const list = state.habits.filter((h) => isScheduled(h, date));
  const doneCount = list.filter((h) => (state.counts.get(h.id) || 0) >= targetOf(h)).length;
  $('#progress-text').textContent = `${doneCount} / ${list.length}`;
  $('#progress-fill').style.width = list.length ? `${(doneCount / list.length) * 100}%` : '0';

  $('#empty-today').hidden = list.length > 0;
  $('#habit-list').innerHTML = list.map(habitItem).join('');
  state.lastCompleted = null;
}

function habitItem(h) {
  const target = targetOf(h);
  const c = Math.min(state.counts.get(h.id) || 0, target);
  const done = c >= target;
  const p = c / target;
  const cls = ['habit', done && 'done', state.lastCompleted === h.id && 'pop'].filter(Boolean).join(' ');
  const meta = [];
  if (h.target) meta.push(`<span>${esc(h.target)}</span>`);
  if (target > 1) meta.push(`<span>${c} / ${target}</span>`);
  else if (!h.target) meta.push(`<span>${done ? 'Fait' : 'À faire'}</span>`);
  if (h.reminder) meta.push(`<span class="bell">${esc(h.reminder)}</span>`);

  const action = done ? 'Annuler' : target > 1 ? 'Ajouter 1 à' : 'Valider';
  return `
    <li class="${cls}" data-id="${esc(h.id)}">
      <button class="check" data-action="tap" aria-label="${action} « ${esc(h.name)} »" aria-pressed="${done}">
        <svg viewBox="0 0 44 44" aria-hidden="true">
          <circle class="track" cx="22" cy="22" r="19"/>
          <circle class="prog" cx="22" cy="22" r="19" stroke-dasharray="${RING}" stroke-dashoffset="${RING * (1 - p)}"/>
          <path class="tick" d="M14 22.5l5.5 5.5L30.5 17"/>
        </svg>
        ${target > 1 && !done ? `<span class="count">${c}</span>` : ''}
      </button>
      <div class="habit-body" data-action="edit" role="button" tabindex="0" aria-label="Modifier « ${esc(h.name)} »">
        <div class="habit-name">${esc(h.name)}</div>
        <div class="habit-meta">${meta.join('')}</div>
      </div>
      ${target > 1 && c > 0 ? `<button class="minus" data-action="minus" aria-label="Retirer 1 à « ${esc(h.name)} »">−</button>` : ''}
    </li>`;
}

async function onListClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const id = el.closest('.habit').dataset.id;
  const habit = state.habits.find((h) => h.id === id);
  if (!habit) return;

  if (el.dataset.action === 'edit') return openForm(habit);

  const target = targetOf(habit);
  const c = state.counts.get(id) || 0;
  let next;
  if (el.dataset.action === 'minus') next = Math.max(0, c - 1);
  else next = c >= target ? 0 : c + 1;

  await db.setEntry(id, state.date, next);
  if (next >= target && c < target) {
    navigator.vibrate?.(12);
    state.lastCompleted = id;
  }
  await renderToday();
  if (state.date === state.today) scheduleReminders();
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
    const lead = (fromKey(s.heatmap[0].key).getDay() + 6) % 7; // décalage pour commencer la grille un lundi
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

// ---------- Navigation ----------
function setView(view) {
  state.view = view;
  $('#view-today').hidden = view !== 'today';
  $('#view-stats').hidden = view !== 'stats';
  $('#add-btn').hidden = view !== 'today';
  document.querySelectorAll('.tab').forEach((t) => {
    const active = t.dataset.view === view;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  return view === 'today' ? renderToday() : renderStats();
}

function goToDate(key) {
  if (key > state.today) return;
  state.date = key;
  renderToday();
}

// ---------- Formulaire ----------
const sheet = $('#habit-sheet');
const form = $('#habit-form');

function openForm(habit = null) {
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
  await (state.view === 'today' ? renderToday() : renderStats());
  toast(prev ? 'Habitude mise à jour' : 'Habitude ajoutée');

  if (habit.reminder) await ensureNotificationPermission();
  scheduleReminders();
}

async function onDelete() {
  const habit = state.editing;
  if (!habit) return;
  if (!confirm(`Supprimer « ${habit.name} » et tout son historique ?`)) return;
  await db.deleteHabit(habit.id);
  sheet.close();
  await loadHabits();
  await (state.view === 'today' ? renderToday() : renderStats());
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

// ---------- Changement de jour (app restée ouverte après minuit) ----------
function checkDayChange() {
  const now = todayKey();
  if (now === state.today) return;
  const wasOnToday = state.date === state.today;
  state.today = now;
  if (wasOnToday) state.date = now;
  setView(state.view);
  scheduleReminders();
}

// ---------- Démarrage ----------
async function init() {
  $('#habit-list').addEventListener('click', onListClick);
  $('#habit-list').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.habit-body')) { e.preventDefault(); onListClick(e); }
  });
  $('#prev-day').addEventListener('click', () => goToDate(addDays(state.date, -1)));
  $('#next-day').addEventListener('click', () => goToDate(addDays(state.date, 1)));
  $('#back-today').addEventListener('click', () => goToDate(state.today));
  $('#add-btn').addEventListener('click', () => openForm());
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

  form.addEventListener('submit', onSubmit);
  form.addEventListener('change', (e) => { if (e.target.name === 'frequency') syncDaysPicker(); });
  form.querySelector('[data-close]').addEventListener('click', () => sheet.close());
  $('#delete-btn').addEventListener('click', onDelete);
  // Toucher le fond sombre ferme la feuille
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

  // Flèches du clavier pour changer de jour (sur ordinateur)
  document.addEventListener('keydown', (e) => {
    if (sheet.open || state.view !== 'today' || e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowLeft') goToDate(addDays(state.date, -1));
    if (e.key === 'ArrowRight') goToDate(addDays(state.date, 1));
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDayChange(); });
  setInterval(checkDayChange, 60_000);

  await loadHabits();
  await setView('today');
  scheduleReminders();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Service worker non enregistré :', err));
  }
}

init();
