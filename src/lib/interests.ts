import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const KEYS = ["amenity", "tourism", "shop", "leisure", "historic"] as const;
const VALUE = z.string().regex(/^[a-z_]+$/);

const TagSchema = z.object({
  key: z.enum(KEYS),
  values: z.array(VALUE).min(1).max(8),
});

const ThemeSchema = z.object({
  label: z.string().min(1).max(80),
  emphasis: z.enum(["strong", "moderate", "light", "avoid"]),
  tags: z.array(TagSchema).max(4),
});

const ProfileSchema = z.object({
  themes: z.array(ThemeSchema).max(20),
  sightseeing: z.enum(["lots", "some", "none"]),
  notes: z.string().max(300),
});

export type Tag = z.infer<typeof TagSchema>;
export type Theme = z.infer<typeof ThemeSchema>;
export type TripProfile = z.infer<typeof ProfileSchema>;

export const EMPTY_PROFILE: TripProfile = {
  themes: [],
  sightseeing: "lots",
  notes: "",
};

const cache = new Map<string, TripProfile>();

const SYSTEM_PROMPT = `You turn a traveler's description of their trip into a profile for finding places on OpenStreetMap.
The traveler's interests and remarks describe how they want to travel. There is no fixed ranking between them.
Read the whole description and judge what this particular person would most likely want.

Create one theme for every kind of activity, place, meal, drink, rest, or mood the traveler mentions, including
food, street food, lunch, drinks, bars, photography spots, stroll, rest at the hotel, and heritage.

If the traveler describes specific days or times, put that into the theme label, for example
"Day 1 evening: stroll and good food" or "Day 2: street food". This lets the planner place each theme on the right day.

For each theme, give:
- label: a short name for the theme, close to the traveler's own words
- emphasis: strong, moderate, light, or avoid. Use avoid only when the traveler clearly does not want that theme.
- tags: OpenStreetMap tags that find places for it. Keys must be one of amenity, tourism, shop, leisure, historic.
  Values are lowercase OSM values.

Examples of tags:
- nightlife, clubbing, bars, drinks: amenity = nightclub, bar, pub
- food, lunch, dinner: amenity = restaurant, cafe, food_court
- street food: amenity = fast_food, food_court
- rest, sleeping at a hotel: tourism = hotel, guest_house
- shopping: shop = mall, department_store, clothes; amenity = marketplace
- nature, parks, stroll: leisure = park, garden, nature_reserve
- photography, scenic views: tourism = viewpoint, attraction
- art: tourism = gallery, museum, artwork
- heritage, history, temples: historic = monument, fort, palace, temple; tourism = museum

sightseeing: lots if the traveler wants many general sights, some if sightseeing is a side part, none if they clearly do not want it.

Do not add themes the traveler did not hint at. Keep notes to one short sentence.
Return at most 20 themes.`;

// Built-in mapping for when Gemini is unavailable. Reads both interests and remarks
type FallbackTheme = {
  label: string;
  words: string[];
  tags: Tag[];
  negate?: RegExp;
};

const FALLBACK_THEMES: FallbackTheme[] = [
  {
    label: "nightlife",
    words: ["club", "clubbing", "party", "nightlife", "bar", "pub", "drink", "night"],
    tags: [{ key: "amenity", values: ["nightclub", "bar", "pub"] }],
  },
  {
    label: "street food",
    words: ["street food"],
    tags: [{ key: "amenity", values: ["fast_food", "food_court"] }],
  },
  {
    label: "food",
    words: ["food", "restaurant", "lunch", "dinner", "eat", "cuisine", "cafe", "meal"],
    tags: [{ key: "amenity", values: ["restaurant", "cafe", "food_court"] }],
  },
  {
    label: "heritage",
    words: ["heritage", "histor", "temple", "monument", "fort", "palace", "architecture"],
    tags: [
      { key: "historic", values: ["monument", "fort", "palace", "temple"] },
      { key: "tourism", values: ["museum"] },
    ],
    negate: /(no|not|skip|avoid|without|don'?t|do not)[^.]{0,30}(histor|heritage|temple|monument)/,
  },
  {
    label: "photography",
    words: ["photo", "picture", "photogenic", "scenic", "view"],
    tags: [{ key: "tourism", values: ["viewpoint", "attraction"] }],
  },
  {
    label: "rest at hotel",
    words: ["rest", "sleep", "hotel", "room", "relax"],
    tags: [{ key: "tourism", values: ["hotel", "guest_house"] }],
  },
  {
    label: "stroll and parks",
    words: ["stroll", "walk", "park", "nature", "garden", "hike"],
    tags: [{ key: "leisure", values: ["park", "garden", "nature_reserve"] }],
  },
  {
    label: "art",
    words: ["art", "gallery", "museum"],
    tags: [{ key: "tourism", values: ["gallery", "museum", "artwork"] }],
  },
  {
    label: "shopping",
    words: ["shop", "market", "mall"],
    tags: [
      { key: "shop", values: ["mall", "department_store", "clothes"] },
      { key: "amenity", values: ["marketplace"] },
    ],
  },
];

function fallbackProfile(interests: string[], remarks: string): TripProfile {
  const text = `${interests.join(", ")}. ${remarks}`.toLowerCase();
  const themes: Theme[] = [];

  for (const f of FALLBACK_THEMES) {
    if (!f.words.some((w) => text.includes(w))) continue;
    const avoided = f.negate ? f.negate.test(text) : false;
    themes.push({
      label: f.label,
      emphasis: avoided ? "avoid" : "moderate",
      tags: f.tags,
    });
  }

  const sightseeing = /(no|skip|without|don'?t want)[^.]{0,20}(sightseeing|sights)/.test(text)
    ? "none"
    : "some";

  return {
    themes,
    sightseeing,
    notes: "Built from keywords, because the AI profile was unavailable.",
  };
}

function isBusy(err: unknown) {
  const msg = String(err);
  return msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("429");
}

export async function mapProfile(interests: string[], remarks: string): Promise<TripProfile> {
  const cleanInterests = [...new Set(interests.map((s) => s.trim()).filter(Boolean))];
  const cleanRemarks = remarks.trim();
  if (cleanInterests.length === 0 && cleanRemarks.length === 0) return EMPTY_PROFILE;

  const cacheKey = JSON.stringify([
    cleanInterests.map((s) => s.toLowerCase()).sort(),
    cleanRemarks.toLowerCase(),
  ]);
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: JSON.stringify({ interests: cleanInterests, remarks: cleanRemarks }),
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema: z.toJSONSchema(ProfileSchema),
        },
      });
      const parsed = ProfileSchema.safeParse(JSON.parse(response.text ?? ""));
      if (parsed.success && parsed.data.themes.length > 0) {
        cache.set(cacheKey, parsed.data);
        console.log("Trip profile themes:", parsed.data.themes.map((t) => `${t.label} (${t.emphasis})`));
        return parsed.data;
      }
      console.warn("Trip profile had no usable themes, attempt", attempt);
    } catch (err) {
      console.warn("Trip profile failed, attempt", attempt, String(err).slice(0, 120));
      if (!isBusy(err) && attempt >= 2) break;
    }
    await new Promise((r) => setTimeout(r, 3000 * attempt));
  }

  console.warn("Trip profile gave up. Using built-in keyword mapping instead.");
  const fallback = fallbackProfile(cleanInterests, cleanRemarks);
  console.log("Fallback themes:", fallback.themes.map((t) => `${t.label} (${t.emphasis})`));
  return fallback;
}