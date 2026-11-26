// Pure helpers (no Firebase) that decide which "lane" a B/L belongs to. A lane is
// one pair of parties: (consignor, consignee). Suggestions are stored and read per
// lane and per staff member, so one customer's history never reaches another.
// Shared by the app (services/suggestions.js) and the migration script.

// First non-empty line of a party block = its name.
export function partyName(text) {
  return (
    String(text || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || ""
  );
}

export const partyKey = (text) =>
  partyName(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// cyrb53 (two seeds) -> 28 hex chars. Not a secret, just a stable namespace id.
export function hash(str) {
  const run = (seed) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
  };
  return run(1) + run(2);
}

// null until BOTH parties are filled in: with one missing there is no safe lane.
export function laneIdFor(consignor, consignee) {
  const a = partyKey(consignor);
  const b = partyKey(consignee);
  return a && b ? hash(a + "|" + b) : null;
}

export const partyIdFor = (text) => {
  const k = partyKey(text);
  return k ? hash(k) : null;
};

export const valueKey = (v) =>
  String(v)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60) || "_";

// Fields that get suggestions from earlier B/Ls of the same consignor + consignee pair.
export const SUGGEST_KEYS = [
  "NotifyParty",
  "PlaceOfAcceptance",
  "PortOfLoading",
  "PortOfDischarge",
  "VesselVoyage",
  "PlaceOfDelivery",
  "ModeOfTransport",
  "Route",
  "Marks",
  "Description",
  "DeliveryAgent",
  "NumberOfBl",
  "FreightPayable",
];
