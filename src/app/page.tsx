"use client";
import { useState } from "react";
import type { Itinerary } from "@/lib/schemas";

export default function Home() {
  const [destination, setDestination] = useState("Kyoto, Japan");
  const [days, setDays] = useState(3);
  const [budget, setBudget] = useState<"budget" | "mid" | "luxury">("mid");
  const [pace, setPace] = useState<"relaxed" | "balanced" | "packed">("balanced");
  const [interests, setInterests] = useState("culture, food");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setItinerary(null);

    const res = await fetch("/api/itinerary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        destination,
        days,
        budget,
        pace,
        interests: interests.split(",").map((s) => s.trim()).filter(Boolean),
      }),
    });

    const data = await res.json();
    if (!res.ok) setError("Could not generate the plan. Check the terminal for details.");
    else setItinerary(data);
    setLoading(false);
  }

  return (
    <main className="mx-auto max-w-2xl p-8">
      <h1 className="mb-6 text-3xl font-bold">AI Travel Planner</h1>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1">
          Destination
          <input className="rounded border p-2" value={destination}
            onChange={(e) => setDestination(e.target.value)} />
        </label>

        <label className="flex flex-col gap-1">
          Days
          <input type="number" min={1} max={14} className="rounded border p-2" value={days}
            onChange={(e) => setDays(Number(e.target.value))} />
        </label>

        <label className="flex flex-col gap-1">
          Budget
          <select className="rounded border p-2" value={budget}
            onChange={(e) => setBudget(e.target.value as typeof budget)}>
            <option value="budget">Budget</option>
            <option value="mid">Mid-range</option>
            <option value="luxury">Luxury</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          Pace
          <select className="rounded border p-2" value={pace}
            onChange={(e) => setPace(e.target.value as typeof pace)}>
            <option value="relaxed">Relaxed</option>
            <option value="balanced">Balanced</option>
            <option value="packed">Packed</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          Interests (comma separated)
          <input className="rounded border p-2" value={interests}
            onChange={(e) => setInterests(e.target.value)} />
        </label>

        <button disabled={loading}
          className="rounded bg-black p-2 text-white disabled:opacity-50">
          {loading ? "Planning your days..." : "Plan my trip"}
        </button>
      </form>

      {error && <p className="mt-4 text-red-600">{error}</p>}

      {itinerary && (
        <section className="mt-8 flex flex-col gap-6">
          {itinerary.days.map((day) => (
            <div key={day.dayNumber} className="rounded border p-4">
              <h2 className="text-xl font-semibold">
                Day {day.dayNumber}: {day.theme}
              </h2>
              <ul className="mt-2 flex flex-col gap-2">
                {day.activities.map((a, i) => (
                  <li key={i}>
                    <span className="font-medium">{a.time}</span> {a.placeName}
                    <span className="text-sm text-gray-600">
                      {" "}({a.durationMinutes} min, {a.estimatedCost})
                    </span>
                    <p className="text-sm">{a.description}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}