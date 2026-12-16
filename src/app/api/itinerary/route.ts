import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { getCandidates } from "@/lib/places";
import { TripRequestSchema, ItinerarySchema } from "@/lib/schemas";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function POST(req: Request) {
  const parsed = TripRequestSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }
  const trip = parsed.data;

  const candidates = await getCandidates(trip.destination);
  const shortlist = candidates.map((c) => `- ${c.name} (${c.category})`).join("\n");

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: `Trip request:\n${JSON.stringify(trip)}\n\nShortlist:\n${shortlist}`,
    config: {
      systemInstruction:
        "You are an expert travel planner. Build a day-by-day itinerary using ONLY the " +
        "places in the provided shortlist. Use the placeName field to copy a shortlist " +
        "name exactly. Group nearby places on the same day, respect the pace and budget, " +
        "and use 24-hour times. Do not invent places.",
      responseMimeType: "application/json",
      responseJsonSchema: z.toJSONSchema(ItinerarySchema),
    },
  });

  let data: unknown;
  try {
    data = JSON.parse(response.text ?? "");
  } catch {
    return NextResponse.json({ error: "Model returned invalid JSON" }, { status: 502 });
  }

  // Validate the model's output against the same schema as before
  const checked = ItinerarySchema.safeParse(data);
  if (!checked.success) {
    return NextResponse.json({ error: "Itinerary failed validation" }, { status: 502 });
  }
  return NextResponse.json(checked.data);
}