import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Only these OSM keys are allowed, so the model can't inject arbitrary queries
const ALLOWED_KEYS = ["amenity", "tourism", "shop", "leisure", "historic"] as const;

const RuleSchema = z.object({
  key: z.enum(ALLOWED_KEYS),
  // Plain lowercase OSM values only, such as "nightclub" or "cafe"
  values: z.array(z.string().regex(/^[a-z_]+$/)).min(1).max(6),
});
const MappingSchema = z.object({ rules: z.array(RuleSchema).max(8) });

export type InterestRule = z.infer<typeof RuleSchema>;

const cache = new Map<string, InterestRule[]>();

const SYSTEM_PROMPT = `You translate a traveler's interests into OpenStreetMap tags.
Use only these keys: amenity, tourism, shop, leisure, historic.
Use real OSM values in lowercase, for example:
- nightclub, bar, pub (amenity) for clubbing or nightlife
- restaurant, cafe, food_court (amenity) for food
- museum, gallery, viewpoint (tourism) for art and culture
- mall, department_store, marketplace (shop or amenity) for shopping
- park, garden, nature_reserve (leisure) for nature
- temple, monument, fort, palace (historic) for heritage
Return at most 8 rules. Skip interests that have no sensible tag.`;

export async function mapInterests(interests: string[]): Promise<InterestRule[]> {
  const clean = interests.map((s) => s.trim().toLowerCase()).filter(Boolean).sort();
  if (clean.length === 0) return [];

  const cacheKey = clean.join("|");
  const hit = cache.get(cacheKey);
  if (hit) return hit;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Traveler interests: ${JSON.stringify(clean)}`,
      config: {
        systemInstruction: SYSTEM_PROMPT,
        responseMimeType: "application/json",
        responseJsonSchema: z.toJSONSchema(MappingSchema),
      },
    });
    const parsed = MappingSchema.safeParse(JSON.parse(response.text ?? ""));
    const rules = parsed.success ? parsed.data.rules : [];
    cache.set(cacheKey, rules);
    return rules;
  } catch {
    // If the mapping fails, fall back to the default places instead of breaking the trip
    return [];
  }
}