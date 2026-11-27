const DB_NAME = "allvs-local-game-data";
const STORE = "records";
const VERSION = 1;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read(key, fallback) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = database.transaction(STORE).objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result ? request.result.value : fallback);
    request.onerror = () => reject(request.error);
  });
}

async function write(key, value) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put({ key, value });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function getGameSettings(gameId) {
  const saved = await read(`settings:${gameId}`, null);
  return saved || {
    countryIds: gameId === "color-battle"
      ? ["red", "blue", "green", "yellow", "purple", "orange"]
      : ["BD", "BR", "JP", "RO", "AR", "FR"],
    rounds: 0,
    roundLimit: 0,
    durationMinutes: 0,
    speed: 1,
    automatic: true,
    sound: false,
    announceWinner: true,
    theme: "midnight",
    style: "float"
  };
}

export async function saveGameSettings(gameId, settings) {
  await write(`settings:${gameId}`, settings);
}

export async function getGameStats(gameId) {
  return read(`stats:${gameId}`, { completedRounds: 0, wins: {}, history: [] });
}

export async function saveGameStats(gameId, stats) {
  await write(`stats:${gameId}`, stats);
}
