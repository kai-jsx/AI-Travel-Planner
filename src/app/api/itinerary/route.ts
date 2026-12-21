import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { getCandidates, type Candidate } from "@/lib/places";
import { TripRequestSchema, ItinerarySchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
export const maxDuration = 60;

const SYSTEM_PROMPT =
  "You are an expert travel planner. Build a day-by-day itinerary using ONLY the " +
  "places in the provided shortlist. Use the placeName field to copy a shortlist " +
  "name exactly. Group nearby places on the same day, respect the pace and budget, " +
  "and use 24-hour times. Do not invent places.";

// Retries briefly when Gemini is overloaded (503) or rate limited (429)
async function askGemini(contents: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents,
        config: {
          systemInstruction: SYSTEM_PROMPT,
          responseMimeType: "application/json",
          responseJsonSchema: z.toJSONSchema(ItinerarySchema),
        },
      });
    } catch (err) {
      const msg = String(err);
      const busy = msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("429");
      if (!busy || attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
  throw new Error("Unreachable");
}

export async function POST(req: Request) {
  const parsed = TripRequestSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const trip = parsed.data;

  // 1. Find real places. Return JSON even if this step fails
  let candidates: Candidate[];
  try {
    candidates = await getCandidates(trip.destination);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Places lookup failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  // Too few places means the destination is too broad or unknown
  if (candidates.length < 5) {
    return NextResponse.json(
      {
        error: `Not enough places found for "${trip.destination}". Try a city, such as "Kolkata, India".`,
      },
      { status: 422 },
    );
  }

  const allowed = new Set(candidates.map((c) => c.name));
  const shortlist = candidates.map((c) => `- ${c.name} (${c.category})`).join("\n");

  // 2. Ask Gemini for a plan
  let response;
  try {
    response = await askGemini(
      `Trip request:\n${JSON.stringify(trip)}\n\nShortlist:\n${shortlist}`,
    );
  } catch {
    return NextResponse.json(
      { error: "The AI planner is busy right now. Please try again in a minute." },
      { status: 503 },
    );
  }

  // 3. Check the output
  let data: unknown;
  try {
    data = JSON.parse(response.text ?? "");
  } catch {
    return NextResponse.json({ error: "Model returned invalid JSON" }, { status: 502 });
  }

  const checked = ItinerarySchema.safeParse(data);
  if (!checked.success) {
    return NextResponse.json({ error: "Itinerary failed validation" }, { status: 502 });
  }

  // 4. Remove any stop that isn't in the shortlist
  const days = checked.data.days.map((d) => ({
    ...d,
    activities: d.activities.filter((a) => allowed.has(a.placeName)),
  }));

  // Never save a plan with zero stops
  const totalStops = days.reduce((n, d) => n + d.activities.length, 0);
  if (totalStops === 0) {
    return NextResponse.json(
      { error: "The planner could not build a plan from these places. Please try again." },
      { status: 422 },
    );
  }

  // 5. Store coordinates and photos per place so the trip page needs no extra lookups
  const places = Object.fromEntries(
    candidates.map((c) => [
      c.name,
      { lat: c.lat, lng: c.lng, category: c.category, photo: c.photo ?? null },
    ]),
  );
  const itinerary = { destination: checked.data.destination, days, places };

  // 6. Save the trip
  const { data: saved, error } = await supabase
    .from("trips")
    .insert({ destination: trip.destination, request: trip, itinerary })
    .select("id")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ id: saved.id, ...itinerary });
}