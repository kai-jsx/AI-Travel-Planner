import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { getCandidates, type Candidate } from "@/lib/places";
import { TripRequestSchema, ItinerarySchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
export const maxDuration = 60;

const SYSTEM_PROMPT =
  "You plan a day-by-day trip for one traveler. The traveler describes how they want to travel " +
  "through their interests and remarks. There is no fixed ranking between them: read the whole " +
  "description and plan the trip the way this particular person would most likely want it, including " +
  "any balance between activities, rest, food, nightlife, and sightseeing their words suggest. " +
  "Pace and budget are starting defaults; the traveler's own words can change them. " +
  "If the description is vague, choose a sensible balance and keep it consistent. " +
  "Use placeName to copy a name from the shortlist exactly, and use only shortlist names. " +
  "The shortlist notes ('for <theme>') only help you decide what fits. Never write them, " +
  "or the words 'shortlist', 'theme', 'interest', 'remarks', or any tag, into the output. " +
  "Group nearby places on the same day, use 24-hour times, and describe each place in plain language. " +
  "If the shortlist does not cover something the traveler wants, leave it out rather than inventing a place.";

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
    const message = parsed.error.issues[0]?.message ?? "Please check your details.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const trip = parsed.data;

  // 1. Find real places, shaped by the traveler's interests and remarks
  let candidates: Candidate[];
  try {
    candidates = await getCandidates(trip.destination, trip.interests, trip.remarks);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Places lookup failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  if (candidates.length < 5) {
    return NextResponse.json(
      {
        error: `Not enough places found for "${trip.destination}". Try a city, such as "Kolkata, India".`,
      },
      { status: 422 },
    );
  }

  // Interests were given but none matched a place, so the plan would ignore them
  if (trip.interests.length > 0 && candidates.every((c) => !c.interest)) {
    return NextResponse.json(
      { error: "The planner could not match your interests right now. Please try again in a minute." },
      { status: 503 },
    );
  }

  const allowed = new Set(candidates.map((c) => c.name));
  const shortlist = candidates
    .map((c) => `- ${c.name} (${c.category}${c.interest ? `, for ${c.interest}` : ""})`)
    .join("\n");

  // 2. Ask Gemini for a plan from the traveler's full description
  let response;
  try {
    response = await askGemini(
      `Traveler's description (JSON):\n${JSON.stringify(trip)}\n\nShortlist:\n${shortlist}`,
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

  // 6. Save the trip, including the request and remarks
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