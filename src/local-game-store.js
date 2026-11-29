import { countries } from "./countries.js";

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
  const defaultCountryIds = gameId === "color-battle"
    ? ["red", "blue", "green", "yellow", "purple", "orange"]
    : countries.map((country) => country.id);
  const defaults = {
    countryIds: defaultCountryIds,
    rounds: 0,
    roundLimit: 0,
    durationMinutes: 0,
    speed: 1,
    baseSpeedMultiplier: 1.5,
    speedBoost: 1,
    ballSizeBoost: 0.2,
    exitGapDegrees: 46,
    roundDelaySeconds: 4,
    automatic: true,
    sound: false,
    announceWinner: true,
    theme: "midnight",
    style: "float"
  };
  if (!saved) return defaults;

  const allowedCountryIds = new Set(defaultCountryIds);
  const savedCountryIds = Array.isArray(saved.countryIds)
    ? [...new Set(saved.countryIds.filter((countryId) => allowedCountryIds.has(countryId)))]
    : defaultCountryIds;
  return {
    ...defaults,
    ...saved,
    countryIds: savedCountryIds.length >= 2 ? savedCountryIds : defaultCountryIds
  };
}

export async function saveGameSettings(gameId, settings) {
  await write(`settings:${gameId}`, settings);
}

export async function getGameStats(gameId) {
  return read(`stats:${gameId}`, { completedRounds: 0, wins: {}, history: [], drops: [] });
}

export async function saveGameStats(gameId, stats) {
  await write(`stats:${gameId}`, stats);
}

export async function getPendingGameRounds(userId, gameId) {
  const pending = await read(`pending-rounds:${userId}`, []);
  return pending.filter((round) => round.gameId === gameId);
}

export async function enqueueGameRound(userId, round) {
  const key = `pending-rounds:${userId}`;
  const pending = await read(key, []);
  if (pending.some((item) => item.roundId === round.roundId && item.gameId === round.gameId)) return;
  await write(key, [...pending, round]);
}

export async function removePendingGameRound(userId, gameId, roundId) {
  const key = `pending-rounds:${userId}`;
  const pending = await read(key, []);
  await write(key, pending.filter((round) => round.gameId !== gameId || round.roundId !== roundId));
}
