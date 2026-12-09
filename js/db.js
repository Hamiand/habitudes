// Accès IndexedDB : deux magasins
//  - habits  : { id, name, description, target, targetCount, frequency, days, reminder, createdAt }
//  - entries : { habitId, date: 'AAAA-MM-JJ', count }  (clé composée [habitId, date])

const DB_NAME = 'habitudes';
const DB_VERSION = 1;
let dbPromise;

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
    };
    req.onsuccess = () => resolve(req.result);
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

  // count = 0 supprime l'entrée (pas de ligne inutile en base)
  setEntry: (habitId, date, count) =>
    run('entries', 'readwrite', (s) => (count > 0 ? s.put({ habitId, date, count }) : s.delete([habitId, date]))),
};
