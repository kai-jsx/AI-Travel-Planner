import { NextResponse } from "next/server";
import { getCandidates } from "@/lib/places";

export async function GET(req: Request) {
  const city = new URL(req.url).searchParams.get("city");
  if (!city || city.length < 2) {
    return NextResponse.json({ error: "Missing city" }, { status: 400 });
  }
  try {
    const places = await getCandidates(city);
    return NextResponse.json({ city, count: places.length, places });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Lookup failed";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}