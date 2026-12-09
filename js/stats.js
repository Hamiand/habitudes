import { addDays, isScheduled } from './dates.js';

export const targetOf = (habit) => Math.max(1, habit.targetCount || 1);

// Statut d'un jour : done | partial | missed | off (non prévu) | none (avant création / futur) | pending (aujourd'hui, pas fini)
export function dayStatus(habit, counts, key, today) {
  if (key > today || key < habit.createdAt) return 'none';
  if (!isScheduled(habit, key)) return 'off';
  const c = counts.get(key) || 0;
  if (c >= targetOf(habit)) return 'done';
  if (key === today) return c > 0 ? 'partial' : 'pending';
  return c > 0 ? 'partial' : 'missed';
}

/**
 * counts : Map<'AAAA-MM-JJ', nombre>
 * - Seuls les jours prévus comptent ; les jours non prévus ne cassent pas la série.
 * - Aujourd'hui, tant qu'il n'est pas terminé, n'est ni compté ni pénalisant.
 * - Un jour partiel casse la série (seuls les jours complets comptent).
 */
export function computeStats(habit, counts, today) {
  let run = 0;
  let longest = 0;
  let scheduled = 0;
  let done = 0;

  for (let k = habit.createdAt; k <= today; k = addDays(k, 1)) {
    const s = dayStatus(habit, counts, k, today);
    if (s === 'off' || s === 'none') continue;
    if (k === today && s !== 'done') continue;
    scheduled++;
    if (s === 'done') {
      done++;
      run++;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }

  const heatmap = [];
  for (let i = 29; i >= 0; i--) {
    const key = addDays(today, -i);
    heatmap.push({ key, status: dayStatus(habit, counts, key, today), count: counts.get(key) || 0 });
  }

  return {
    current: run,
    longest,
    rate: scheduled ? Math.round((done / scheduled) * 100) : null,
    heatmap,
  };
}
