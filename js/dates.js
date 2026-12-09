// Dates manipulées sous forme de clés locales 'AAAA-MM-JJ' (comparables comme des chaînes).

const pad = (n) => String(n).padStart(2, '0');

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const fromKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const todayKey = () => toKey(new Date());

export const addDays = (key, n) => {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
};

// 0 = dimanche … 6 = samedi
export const weekday = (key) => fromKey(key).getDay();

// L'habitude est-elle prévue ce jour-là ?
export function isScheduled(habit, key) {
  if (key < habit.createdAt) return false;
  const day = weekday(key);
  switch (habit.frequency) {
    case 'weekdays': return day >= 1 && day <= 5;
    case 'custom': return (habit.days || []).includes(day);
    default: return true;
  }
}

const DAY_NAMES = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

export function describeFrequency(habit) {
  if (habit.frequency === 'weekdays') return 'Du lundi au vendredi';
  if (habit.frequency === 'custom') {
    const days = ORDER.filter((d) => (habit.days || []).includes(d));
    return days.length === 7 ? 'Tous les jours' : days.map((d) => DAY_NAMES[d]).join(' ');
  }
  return 'Tous les jours';
}
