// Accès IndexedDB : trois magasins
//  - habits  : { id, name, description, target, targetCount, frequency, days, reminder, createdAt }
//  - entries : { habitId, date: 'AAAA-MM-JJ', count, points }  (clé composée [habitId, date])
//  - settings : { key, value }  (préférences, depuis la version 2)

const DB_NAME = 'habitudes';
const DB_VERSION = 2;
let dbPromise;
let blockedListener = null;

// Appelé avec true quand une ancienne version ouverte ailleurs bloque la mise à niveau, puis false quand c'est débloqué.
export function onBlocked(fn) { blockedListener = fn; }

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('habits')) {
        db.createObjectStore('habits', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('entries')) {
        const store = db.createObjectStore('entries', { keyPath: ['habitId', 'date'] });
        store.createIndex('byHabit', 'habitId');
        store.createIndex('byDate', 'date');
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onblocked = () => blockedListener?.(true);
    req.onsuccess = () => {
      blockedListener?.(false);
      const db = req.result;
      // Une version plus récente de l'app (autre onglet) demande une mise à niveau : on libère la base.
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// Exécute fn(store) dans une transaction et résout avec le résultat de la requête renvoyée.
async function run(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const req = fn(tx.objectStore(storeName));
    let result;
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const db = {
  getHabits: () => run('habits', 'readonly', (s) => s.getAll()),
  putHabit: (habit) => run('habits', 'readwrite', (s) => s.put(habit)),

  async deleteHabit(id) {
    const conn = await openDB();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction(['habits', 'entries'], 'readwrite');
      tx.objectStore('habits').delete(id);
      const entries = tx.objectStore('entries');
      entries.index('byHabit').openKeyCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) { entries.delete(cursor.primaryKey); cursor.continue(); }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  getEntriesByDate: (date) => run('entries', 'readonly', (s) => s.index('byDate').getAll(date)),
  getAllEntries: () => run('entries', 'readonly', (s) => s.getAll()),

  // count = 0 supprime l'entrée (pas de ligne inutile en base).
  // points : points gagnés quand l'habitude est terminée (fixés au moment de la validation).
  setEntry: (habitId, date, count, points = 0) =>
    run('entries', 'readwrite', (s) => (count > 0 ? s.put({ habitId, date, count, points }) : s.delete([habitId, date]))),

  async getSettings() {
    const rows = await run('settings', 'readonly', (s) => s.getAll());
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  },
  setSetting: (key, value) => run('settings', 'readwrite', (s) => s.put({ key, value })),

  // Remplace toutes les habitudes et l'historique (import d'une sauvegarde, ou effacement si listes vides)
  async replaceAll(habits, entries) {
    const conn = await openDB();
    return new Promise((resolve, reject) => {
      const tx = conn.transaction(['habits', 'entries'], 'readwrite');
      const hs = tx.objectStore('habits');
      const es = tx.objectStore('entries');
      hs.clear();
      es.clear();
      habits.forEach((h) => hs.put(h));
      entries.forEach((e) => es.put(e));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
};
