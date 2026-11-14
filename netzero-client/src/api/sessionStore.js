const databaseName = 'netzero-auth-v2';

export function createSessionStore(initial, indexedDB = (typeof window === 'undefined' ? undefined : window.indexedDB)) {
  if (!indexedDB) {
    let state = initial;
    return { durable: false, read: async () => state,
      async update(change) { state = change(state); return state; } };
  }

  let opening;
  function open() {
    if (!opening) opening = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('session');
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => { database.close(); opening = null; };
        resolve(database);
      };
      request.onerror = request.onblocked = () => reject(new Error('Session storage is unavailable'));
    }).catch(error => { opening = null; throw error; });
    return opening;
  }

  async function run(change) {
    const database = await open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('session', change ? 'readwrite' : 'readonly');
      const store = tx.objectStore('session');
      const read = store.get('current');
      let result, failure;
      read.onsuccess = () => {
        try {
          const previous = read.result || initial;
          result = change ? change(previous) : previous;
          if (change && result !== previous) store.put(result, 'current');
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(failure || new Error('Session storage is unavailable'));
    });
  }
  return { durable: true, read: () => run(), update: run };
}
