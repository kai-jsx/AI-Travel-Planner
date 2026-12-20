import { NextResponse } from "next/server";
import { z } from "zod";
import { supabase } from "@/lib/supabase";
import { TripRequestSchema, ItinerarySchema } from "@/lib/schemas";

const SaveSchema = z.object({
  request: TripRequestSchema,
  itinerary: ItinerarySchema,
});

export async function POST(req: Request) {
  const parsed = SaveSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid trip data" }, { status: 400 });
  }

  const { request, itinerary } = parsed.data;

  const { data, error } = await supabase
    .from("trips")
    .insert({
      destination: request.destination,
      request,
      itinerary,
    })
    .select("id")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ id: data.id });
}