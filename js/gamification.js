// Ludification : jours parfaits, série globale, points, badges, bilan hebdomadaire, citations.
import { addDays, fromKey, toKey, isScheduled } from './dates.js';
import { targetOf } from './stats.js';

// ---------- Points ----------
export const POINTS_SAME_DAY = 10; // habitude validée le jour même
export const POINTS_CATCH_UP = 5;  // rattrapage de la veille

// Points gagnés en validant le jour `date` alors qu'on est le jour `today`
export function pointsFor(date, today) {
  if (date === today) return POINTS_SAME_DAY;
  if (date === addDays(today, -1)) return POINTS_CATCH_UP;
  return 0; // jours plus anciens : enregistrés, mais sans points
}

// Les entrées antérieures à la version 1.2 n'ont pas de champ `points` : on les compte comme « jour même ».
export function pointsOf(entry, habit) {
  if (!habit || entry.count < targetOf(habit)) return 0;
  return entry.points ?? POINTS_SAME_DAY;
}

export function totalPoints(habits, entries) {
  const byId = new Map(habits.map((h) => [h.id, h]));
  return entries.reduce((sum, e) => sum + pointsOf(e, byId.get(e.habitId)), 0);
}

// ---------- Jours parfaits et série globale ----------
// Index : date -> Map(habitId -> count)
export function indexByDate(entries) {
  const byDate = new Map();
  for (const e of entries) {
    if (!byDate.has(e.date)) byDate.set(e.date, new Map());
    byDate.get(e.date).set(e.habitId, e.count);
  }
  return byDate;
}

// 'rest' : aucune habitude prévue (ne casse pas la série) ; 'perfect' : toutes terminées
export function dayState(habits, byDate, key) {
  const scheduled = habits.filter((h) => isScheduled(h, key));
  if (!scheduled.length) return { state: 'rest', done: 0, total: 0 };
  const counts = byDate.get(key);
  const done = scheduled.filter((h) => (counts?.get(h.id) || 0) >= targetOf(h)).length;
  const state = done === scheduled.length ? 'perfect' : done > 0 ? 'partial' : 'none';
  return { state, done, total: scheduled.length };
}

/** Série globale : jours parfaits consécutifs. Aujourd'hui ne compte que s'il est déjà parfait. */
export function overallStreak(habits, byDate, today) {
  if (!habits.length) return { current: 0, longest: 0, perfectDays: 0 };
  const start = habits.reduce((min, h) => (h.createdAt < min ? h.createdAt : min), today);
  let run = 0, longest = 0, perfectDays = 0;
  for (let k = start; k <= today; k = addDays(k, 1)) {
    const { state } = dayState(habits, byDate, k);
    if (state === 'rest') continue;
    if (k === today && state !== 'perfect') continue;
    if (state === 'perfect') {
      run++;
      perfectDays++;
      if (run > longest) longest = run;
    } else run = 0;
  }
  return { current: run, longest, perfectDays };
}

// ---------- Badges ----------
export const MILESTONES = [
  { days: 7, name: 'Première semaine', icon: '🌱', text: '7 jours parfaits d’affilée' },
  { days: 14, name: 'Deux semaines', icon: '🌿', text: '14 jours parfaits d’affilée' },
  { days: 30, name: 'Un mois', icon: '🌳', text: '30 jours parfaits d’affilée' },
  { days: 60, name: 'Deux mois', icon: '⭐', text: '60 jours parfaits d’affilée' },
  { days: 90, name: 'Trimestre', icon: '🏅', text: '90 jours parfaits d’affilée' },
  { days: 365, name: 'Une année', icon: '🏆', text: '365 jours parfaits d’affilée' },
];

// Paliers atteints par la série actuelle et pas encore obtenus
export function newMilestones(currentStreak, earned) {
  const have = new Set(earned.map((b) => b.days));
  return MILESTONES.filter((m) => currentStreak >= m.days && !have.has(m.days));
}

// ---------- Bilan hebdomadaire (semaine du lundi au dimanche) ----------
// Dimanche du dernier bilan dû : ce dimanche dès 18 h, sinon le dimanche précédent.
export function lastSummarySunday(now = new Date()) {
  const d = new Date(now);
  const dow = d.getDay();
  if (dow === 0 && d.getHours() >= 18) return toKey(d);
  d.setDate(d.getDate() - (dow === 0 ? 7 : dow));
  return toKey(d);
}

export function weekSummary(habits, entries, mondayKey, endKey) {
  const byDate = indexByDate(entries);
  const byId = new Map(habits.map((h) => [h.id, h]));
  let completed = 0, scheduled = 0, perfectDays = 0, run = 0, bestRun = 0;
  const perHabit = new Map();

  for (let k = mondayKey; k <= endKey; k = addDays(k, 1)) {
    const { state, done, total } = dayState(habits, byDate, k);
    completed += done;
    scheduled += total;
    if (state === 'rest') continue;
    if (state === 'perfect') { perfectDays++; run++; bestRun = Math.max(bestRun, run); } else run = 0;
    for (const h of habits) {
      if (isScheduled(h, k) && (byDate.get(k)?.get(h.id) || 0) >= targetOf(h)) {
        perHabit.set(h.id, (perHabit.get(h.id) || 0) + 1);
      }
    }
  }

  const points = entries
    .filter((e) => e.date >= mondayKey && e.date <= endKey)
    .reduce((s, e) => s + pointsOf(e, byId.get(e.habitId)), 0);
  let top = null;
  for (const [id, n] of perHabit) if (!top || n > top.n) top = { name: byId.get(id)?.name, n };
  const rate = scheduled ? Math.round((completed / scheduled) * 100) : 0;

  return { mondayKey, endKey, completed, scheduled, rate, perfectDays, bestRun, points, top, message: encouragement(rate, scheduled) };
}

function encouragement(rate, scheduled) {
  if (!scheduled) return 'Une nouvelle semaine commence : choisissez une habitude simple et lancez-vous. 🌅';
  if (rate >= 90) return 'Semaine exceptionnelle ! Votre constance est remarquable, gardez ce rythme. 🌟';
  if (rate >= 70) return 'Très belle semaine. Votre régularité commence à payer, continuez ainsi ! 💪';
  if (rate >= 40) return 'Bonne base cette semaine. Une habitude à la fois, vous progressez. 🌱';
  if (rate > 0) return 'Chaque pas compte. La semaine prochaine est une nouvelle occasion de briller. ☀️';
  return 'Nouvelle semaine, nouveau départ. Commencez demain par une seule habitude. 🌅';
}

// ---------- Citations (une par jour, 30 en rotation) ----------
export const QUOTES = [
  ['Nous sommes ce que nous faisons de manière répétée. L’excellence n’est donc pas un acte, mais une habitude.', 'Will Durant'],
  ['Petit à petit, l’oiseau fait son nid.', 'Proverbe'],
  ['Le succès est la somme de petits efforts, répétés jour après jour.', 'Robert Collier'],
  ['La motivation vous fait démarrer. L’habitude vous fait continuer.', 'Jim Ryun'],
  ['Chaque action que vous accomplissez est un vote pour la personne que vous voulez devenir.', 'James Clear'],
  ['Vous ne vous élevez pas au niveau de vos objectifs : vous retombez au niveau de vos systèmes.', 'James Clear'],
  ['La discipline est le pont entre les objectifs et leur accomplissement.', 'Jim Rohn'],
  ['Ce que vous faites chaque jour compte plus que ce que vous faites de temps en temps.', 'Gretchen Rubin'],
  ['Un voyage de mille lieues commence par un pas.', 'Lao Tseu'],
  ['Goutte à goutte, l’eau creuse la pierre.', 'Proverbe'],
  ['Si tu veux aller vite, marche seul. Si tu veux aller loin, marchons ensemble.', 'Proverbe africain'],
  ['La patience est amère, mais son fruit est doux.', 'Jean-Jacques Rousseau'],
  ['Le meilleur moment pour planter un arbre était il y a vingt ans. Le deuxième meilleur moment, c’est maintenant.', 'Proverbe chinois'],
  ['C’est en forgeant qu’on devient forgeron.', 'Proverbe'],
  ['Le génie n’est qu’une plus grande aptitude à la patience.', 'Buffon'],
  ['Les habitudes sont d’abord des fils d’araignée, puis des câbles.', 'Proverbe espagnol'],
  ['Tomber sept fois, se relever huit.', 'Proverbe japonais'],
  ['Ce n’est pas parce que les choses sont difficiles que nous n’osons pas, c’est parce que nous n’osons pas qu’elles sont difficiles.', 'Sénèque'],
  ['Le courage ne rugit pas toujours. Parfois, c’est la petite voix qui dit en fin de journée : « Je réessaierai demain. »', 'Mary Anne Radmacher'],
  ['Il est dur d’échouer, mais il est pire de n’avoir jamais essayé de réussir.', 'Theodore Roosevelt'],
  ['Les grandes choses ne se font pas par impulsion, mais par une suite de petites choses réunies.', 'Vincent van Gogh'],
  ['Il n’y a que le premier pas qui coûte.', 'Madame du Deffand'],
  ['Patience et longueur de temps font plus que force ni que rage.', 'Jean de La Fontaine'],
  ['Rien ne sert de courir ; il faut partir à point.', 'Jean de La Fontaine'],
  ['Hâtez-vous lentement, et sans perdre courage, vingt fois sur le métier remettez votre ouvrage.', 'Nicolas Boileau'],
  ['Il faut cultiver notre jardin.', 'Voltaire'],
  ['Les petits ruisseaux font les grandes rivières.', 'Proverbe'],
  ['On récolte ce que l’on sème.', 'Proverbe'],
  ['La persévérance est la noblesse de l’obstination.', 'Adrien Decourcelle'],
  ['Rien n’est particulièrement difficile si on le divise en petites tâches.', 'Henry Ford'],
];

export function quoteOfDay(key) {
  const d = fromKey(key);
  const dayNumber = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  const [text, author] = QUOTES[dayNumber % QUOTES.length];
  return { text, author };
}
