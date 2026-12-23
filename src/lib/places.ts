import { getCommonsPhoto, type Photo } from "@/lib/photos";
import { mapProfile, type Tag, type Theme, type TripProfile } from "@/lib/interests";

const USER_AGENT = "ai-travel-planner/0.1 (contact: eagarnandi@gmail.com)";

export type Candidate = {
  name: string;
  category: string;
  lat: number;
  lng: number;
  openingHours?: string;
  hoursVerified: boolean;
  interest?: string;
  photo?: Photo | null;
};

type Cached = { at: number; data: Candidate[] };
const cache = new Map<string, Cached>();
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // a week

type OsmElement = {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

// Names that are too vague or messy to show a traveler
const VAGUE_NAME = /^(unidentified|dome|tomb|gate|pillar|market)$/i;

// How many places each theme gets, based on how much the traveler wants it
const THEME_SLOTS: Record<Theme["emphasis"], number> = {
  strong: 14,
  moderate: 10,
  light: 6,
  avoid: 0,
};
const SIGHTSEEING_SLOTS: Record<TripProfile["sightseeing"], number> = {
  lots: 12,
  some: 6,
  none: 0,
};
const MAX_THEMES_USED = 20; // upper limit on themes that get place slots

async function geocodeCity(city: string) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(city)}`;
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error("Geocoding service failed");
  const [hit] = await res.json();
  if (!hit) throw new Error(`City not found: ${city}`);
  // Nominatim returns [south, north, west, east]
  const [south, north, west, east] = hit.boundingbox.map(Number);
  return { south, north, west, east };
}

// Runs one Overpass query across the mirrors. Each request times out after 25 seconds
async function runOverpass(query: string): Promise<OsmElement[]> {
  let lastError = "no response";

  for (const url of OVERPASS_MIRRORS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(25_000),
      });
      const text = await res.text();
      if (res.ok) {
        try {
          return (JSON.parse(text).elements ?? []) as OsmElement[];
        } catch {
          lastError = `${url} sent a non-JSON response (busy)`;
        }
      } else {
        lastError = `${url} returned ${res.status}`;
      }
    } catch (err) {
      lastError = `${url} failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  throw new Error(`Overpass is busy on all servers. Last error: ${lastError}`);
}

function tagLine(tag: Tag, b: string) {
  return `nwr["${tag.key}"~"^(${tag.values.join("|")})$"]["name"]${b};`;
}

function tagMatches(tags: Record<string, string>, tag: Tag) {
  const v = tags[tag.key];
  return Boolean(v) && tag.values.includes(v);
}

function themeMatches(tags: Record<string, string>, theme: Theme) {
  return theme.tags.some((t) => tagMatches(tags, t));
}

// One combined query for sightseeing and every theme
async function fetchOsmPlaces(
  bbox: { south: number; north: number; west: number; east: number },
  profile: TripProfile,
) {
  const { south, north, west, east } = bbox;
  const b = `(${south},${west},${north},${east})`;
  const lines = new Set<string>();

  if (profile.sightseeing !== "none") {
    lines.add(`nwr["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|theme_park)$"]["name"]${b};`);
    lines.add(`nwr["historic"~"^(monument|castle|fort|palace|temple|memorial|archaeological_site|tomb)$"]["name"]${b};`);
    lines.add(`nwr["amenity"="place_of_worship"]["wikidata"]["name"]${b};`);
    lines.add(`nwr["amenity"="marketplace"]["name"]${b};`);
    lines.add(`nwr["leisure"="park"]["name"]${b};`);
  }

  for (const theme of profile.themes) {
    if (theme.emphasis === "avoid") continue;
    for (const tag of theme.tags) lines.add(tagLine(tag, b));
  }

  if (lines.size === 0) return [];

  const query = `
    [out:json][timeout:60];
    (
      ${[...lines].join("\n      ")}
    );
    out tags center 1500;
  `;

  return runOverpass(query);
}

// Drop places that are closed, disused, abandoned, or demolished
function isDead(tags: Record<string, string>) {
  if (tags.disused || tags.abandoned || tags.demolished) return true;
  return Object.keys(tags).some(
    (k) =>
      k.startsWith("disused:") ||
      k.startsWith("abandoned:") ||
      k.startsWith("was:"),
  );
}

// Higher score = more well-known and better documented
function scoreTags(tags: Record<string, string>) {
  let s = 0;
  if (tags.wikipedia) s += 4;
  if (tags.wikidata) s += 3;
  if (tags.wikimedia_commons) s += 1;
  if (tags.tourism === "attraction" || tags.tourism === "museum") s += 2;
  if (["fort", "castle", "palace"].includes(tags.historic ?? "")) s += 2;
  if (tags.opening_hours) s += 1;
  if (tags.website || tags["contact:website"]) s += 1;
  return s;
}

type Scored = { candidate: Candidate; score: number; avoided: boolean };

function toCandidate(el: OsmElement, profile: TripProfile): Scored | null {
  const tags = el.tags ?? {};
  const name = tags.name?.trim();
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;

  if (!name || lat === undefined || lng === undefined) return null;
  if (name.length < 5 || name.includes(";")) return null;
  if (/unidentified/i.test(name) || VAGUE_NAME.test(name)) return null;
  if (isDead(tags)) return null;

  // Places the traveler wants to avoid are ranked down, not deleted
  const avoided = profile.themes.some(
    (t) => t.emphasis === "avoid" && themeMatches(tags, t),
  );

  // First non-avoided theme this place serves, if any
  const match = profile.themes.find(
    (t) => t.emphasis !== "avoid" && themeMatches(tags, t),
  );

  return {
    candidate: {
      name,
      category:
        tags.tourism ??
        tags.historic ??
        tags.amenity ??
        tags.leisure ??
        tags.shop ??
        "place",
      interest: match?.label,
      lat,
      lng,
      openingHours: tags.opening_hours,
      hoursVerified: Boolean(tags.opening_hours),
    },
    score: scoreTags(tags) + (match ? 10 : 0) - (avoided ? 15 : 0),
    avoided,
  };
}

export async function getCandidates(
  city: string,
  interests: string[] = [],
  remarks = "",
): Promise<Candidate[]> {
  const profile = await mapProfile(interests, remarks);
  const key = `${city.trim().toLowerCase()}|${JSON.stringify(profile)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  const bbox = await geocodeCity(city);
  const elements = await fetchOsmPlaces(bbox, profile);

  const elementsByName = new Map<string, OsmElement>(
    elements.map((e): [string, OsmElement] => [e.tags?.name?.trim() ?? "", e]),
  );

  // Deduplicated pool, best-known first
  const seen = new Set<string>();
  const pool: Scored[] = [];
  for (const el of elements) {
    const item = toCandidate(el, profile);
    if (!item || seen.has(item.candidate.name)) continue;
    seen.add(item.candidate.name);
    pool.push(item);
  }
  pool.sort(
    (a, b) =>
      b.score - a.score || a.candidate.name.localeCompare(b.candidate.name),
  );

  // Each active theme gets slots in proportion to how much the traveler wants it
  const used = new Set<string>();
  const chosen: Scored[] = [];
  const activeThemes = profile.themes
    .filter((t) => t.emphasis !== "avoid")
    .slice(0, MAX_THEMES_USED);
  for (const theme of activeThemes) {
    const picks = pool
      .filter((p) => p.candidate.interest === theme.label && !used.has(p.candidate.name))
      .slice(0, THEME_SLOTS[theme.emphasis]);
    picks.forEach((p) => used.add(p.candidate.name));
    chosen.push(...picks);
  }

  // General sightseeing, sized by the traveler's sightseeing preference
  chosen.push(
    ...pool
      .filter((p) => !used.has(p.candidate.name) && !p.candidate.interest && !p.avoided)
      .slice(0, SIGHTSEEING_SLOTS[profile.sightseeing]),
  );

  // If nothing matched at all, fall back to the best general places
  if (chosen.length === 0) {
    chosen.push(...pool.filter((p) => !p.avoided).slice(0, 10));
  }

  // Photos for the final list only, a few at a time
  const result: Candidate[] = [];
  for (let i = 0; i < chosen.length; i += 8) {
    const slice = chosen.slice(i, i + 8);
    const photos = await Promise.all(
      slice.map((s) => {
        const file = elementsByName.get(s.candidate.name)?.tags?.["wikimedia_commons"];
        return file?.startsWith("File:")
          ? getCommonsPhoto(file)
          : Promise.resolve(null);
      }),
    );
    slice.forEach((s, j) => result.push({ ...s.candidate, photo: photos[j] }));
  }

  cache.set(key, { at: Date.now(), data: result });
  return result;
}