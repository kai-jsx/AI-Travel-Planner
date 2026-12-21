import { getCommonsPhoto, type Photo } from "@/lib/photos";
import { mapInterests, type InterestRule } from "@/lib/interests";

const USER_AGENT = "ai-travel-planner/0.1 (contact: eagarnandi@gmail.com)";

export type Candidate = {
  name: string;
  category: string;
  lat: number;
  lng: number;
  openingHours?: string;
  hoursVerified: boolean;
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

async function fetchOsmPlaces(
  bbox: { south: number; north: number; west: number; east: number },
  rules: InterestRule[],
) {
  const { south, north, west, east } = bbox;
  const b = `(${south},${west},${north},${east})`;

  const interestLines = rules
    .map((r) => `nwr["${r.key}"~"^(${r.values.join("|")})$"]["name"]${b};`)
    .join("\n      ");

  const query = `
    [out:json][timeout:60];
    (
      nwr["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|theme_park)$"]["name"]${b};
      nwr["historic"~"^(monument|castle|fort|palace|temple|memorial|archaeological_site|tomb)$"]["name"]${b};
      nwr["amenity"="place_of_worship"]["wikidata"]["name"]${b};
      nwr["amenity"="marketplace"]["name"]${b};
      nwr["leisure"="park"]["name"]${b};
      ${interestLines}
    );
    out tags center 500;
  `;

  let lastError = "no response";

  for (const url of OVERPASS_MIRRORS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
          },
          body: "data=" + encodeURIComponent(query),
        });

        const text = await res.text();

        if (res.ok) {
          try {
            const json = JSON.parse(text);
            return (json.elements ?? []) as OsmElement[];
          } catch {
            // Server sent an XML or HTML error page with a 200 status
            lastError = `${url} sent a non-JSON response (busy or timed out)`;
          }
        } else {
          lastError = `${url} returned ${res.status}`;
        }
      } catch (err) {
        lastError = `${url} failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }

  throw new Error(`Overpass is busy on all servers. Last error: ${lastError}`);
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

function toCandidate(
  el: OsmElement,
  rules: InterestRule[],
): { candidate: Candidate; score: number } | null {
  const tags = el.tags ?? {};
  const name = tags.name?.trim();
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;

  if (!name || lat === undefined || lng === undefined) return null;
  if (name.length < 5 || name.includes(";")) return null;
  if (/unidentified/i.test(name) || VAGUE_NAME.test(name)) return null;
  if (isDead(tags)) return null;

  // Bonus when a place matches one of the traveler's interests
  const interestMatch = rules.some((r) => r.values.includes(tags[r.key] ?? ""));

  return {
    candidate: {
      name,
      category:
        tags.tourism ??
        tags.historic ??
        tags.amenity ??
        tags.leisure ??
        tags.shop ??
        "attraction",
      lat,
      lng,
      openingHours: tags.opening_hours,
      hoursVerified: Boolean(tags.opening_hours),
    },
    score: scoreTags(tags) + (interestMatch ? 6 : 0),
  };
}

export async function getCandidates(
  city: string,
  interests: string[] = [],
): Promise<Candidate[]> {
  const rules = await mapInterests(interests);
  const key = `${city.trim().toLowerCase()}|${JSON.stringify(rules)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  const bbox = await geocodeCity(city);
  const elements = await fetchOsmPlaces(bbox, rules);

  const elementsByName = new Map<string, OsmElement>(
    elements.map((e): [string, OsmElement] => [e.tags?.name?.trim() ?? "", e]),
  );

  const seen = new Set<string>();
  const scored: { candidate: Candidate; score: number }[] = [];
  for (const el of elements) {
    const item = toCandidate(el, rules);
    if (!item || seen.has(item.candidate.name)) continue;
    seen.add(item.candidate.name);
    scored.push(item);
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || a.candidate.name.localeCompare(b.candidate.name),
  );

  const top = scored.slice(0, 50).map((s) => s.candidate);

  // Fetch photos a few at a time to be gentle on the service
  const result: Candidate[] = [];
  for (let i = 0; i < top.length; i += 8) {
    const chunk = top.slice(i, i + 8);
    const photos = await Promise.all(
      chunk.map((c) => {
        const file = elementsByName.get(c.name)?.tags?.["wikimedia_commons"];
        return file?.startsWith("File:")
          ? getCommonsPhoto(file)
          : Promise.resolve(null);
      }),
    );
    chunk.forEach((c, j) => result.push({ ...c, photo: photos[j] }));
  }

  cache.set(key, { at: Date.now(), data: result });
  return result;
}