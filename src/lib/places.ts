const USER_AGENT = "ai-travel-planner/0.1 (contact: eagarnandi@gmail.com)";

export type Candidate = {
  name: string;
  category: string;
  lat: number;
  lng: number;
  openingHours?: string;
  hoursVerified: boolean;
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

const OVERPASS_MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function fetchOsmPlaces(bbox: { south: number; north: number; west: number; east: number }) {
  const { south, north, west, east } = bbox;
  const b = `(${south},${west},${north},${east})`;
  const query = `
    [out:json][timeout:60];
    (
      nwr["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|theme_park)$"]["name"]${b};
      nwr["historic"~"^(monument|castle|temple|memorial|archaeological_site)$"]["name"]${b};
      nwr["amenity"="marketplace"]["name"]${b};
      nwr["leisure"="park"]["name"]${b};
    );
    out tags center 200;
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

        if (res.ok) {
          const json = await res.json();
          return (json.elements ?? []) as OsmElement[];
        }
        lastError = `${url} returned ${res.status}`;
      } catch (err) {
        lastError = `${url} failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      // Wait a bit longer after each failed attempt
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }

  throw new Error(`Overpass is busy on all servers. Last error: ${lastError}`);
}

// Drop places that are closed, disused, abandoned, or demolished
function isDead(tags: Record<string, string>) {
  if (tags.disused || tags.abandoned || tags.demolished) return true;
  return Object.keys(tags).some(
    (k) => k.startsWith("disused:") || k.startsWith("abandoned:") || k.startsWith("was:")
  );
}

function toCandidate(el: OsmElement): Candidate | null {
  const tags = el.tags ?? {};
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (!tags.name || lat === undefined || lng === undefined) return null;
  if (isDead(tags)) return null;

  return {
    name: tags.name,
    category: tags.tourism ?? tags.historic ?? tags.leisure ?? tags.amenity ?? "attraction",
    lat,
    lng,
    openingHours: tags.opening_hours,
    hoursVerified: Boolean(tags.opening_hours),
  };
}

export async function getCandidates(city: string): Promise<Candidate[]> {
  const key = city.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  const bbox = await geocodeCity(city);
  const elements = await fetchOsmPlaces(bbox);

  const seen = new Set<string>();
  const data: Candidate[] = [];
  for (const el of elements) {
    const c = toCandidate(el);
    if (!c || seen.has(c.name)) continue;
    seen.add(c.name);
    data.push(c);
  }

  const result = data.slice(0, 40);
  cache.set(key, { at: Date.now(), data: result });
  return result;
}