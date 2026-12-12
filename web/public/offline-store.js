function transaction(mode, run) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("atlas-offline", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("trips");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("trips", mode);
      const result = run(tx.objectStore("trips"), tx);
      tx.oncomplete = () => { db.close(); resolve(result?.result); };
      tx.onabort = () => { db.close(); reject(tx.error ?? new Error("Не удалось сохранить поездку.")); };
    };
  });
}

export async function setOwner(owner) {
  let cleared = false;
  await transaction("readwrite", (store) => {
    const current = store.get("owner");
    current.onsuccess = () => {
      if (current.result !== owner || !owner) {
        cleared = true;
        store.clear();
        if (owner) store.put(owner, "owner");
      }
    };
  });
  if (cleared && "BroadcastChannel" in window) {
    const channel = new BroadcastChannel("atlas-offline");
    channel.postMessage("cleared");
    channel.close();
  }
}

export function saveTrip(owner, trip) {
  return transaction("readwrite", (store, tx) => {
    const current = store.get("owner");
    current.onsuccess = () => {
      if (current.result !== owner) tx.abort();
      else store.put(trip, trip.id);
    };
  });
}

export function removeTrip(id) {
  return transaction("readwrite", (store) => store.delete(id));
}

export async function savedTrips() {
  const stored = await transaction("readonly", (store) => store.getAll());
  return stored.filter((entry) => typeof entry === "object").sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

export function todayItems(items, now = new Date()) {
  const offset = now.getTimezoneOffset() * 60000;
  const localDay = new Date(now.getTime() - offset).toISOString().slice(0, 10);
  const dated = items.map((item) => {
    const start = item.start_at?.slice(0, 10) ?? item.day;
    return { item, start, end: item.end_at?.slice(0, 10) ?? start };
  });
  const current = dated.filter(({ start, end }) => start && start <= localDay && end >= localDay);
  if (current.length) return current.map(({ item }) => item);
  const upcoming = dated.filter(({ start }) => start > localDay)
    .sort((a, b) => a.start.localeCompare(b.start));
  if (upcoming.length) return upcoming.filter(({ start }) => start === upcoming[0].start).map(({ item }) => item);
  return dated.filter(({ start }) => !start).map(({ item }) => item);
}
