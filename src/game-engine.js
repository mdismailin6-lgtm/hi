import { battleColors, countries } from "./countries.js";

export function getParticipants(gameId, participantIds) {
  const catalog = gameId === "color-battle" ? battleColors : countries;
  return participantIds.map((id) => catalog.find((participant) => participant.id === id)).filter(Boolean);
}

export function chooseWinner(participantIds, gameId) {
  const participants = getParticipants(gameId, participantIds);
  if (participants.length < 2) {
    throw new Error("Choose at least two participants to start a round.");
  }
  return participants[Math.floor(Math.random() * participants.length)];
}
