"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Budget = "budget" | "mid" | "luxury";
type Pace = "relaxed" | "balanced" | "packed";

const BUDGETS: { value: Budget; label: string }[] = [
  { value: "budget", label: "Budget" },
  { value: "mid", label: "Mid-range" },
  { value: "luxury", label: "Luxury" },
];
const PACES: { value: Pace; label: string }[] = [
  { value: "relaxed", label: "Relaxed" },
  { value: "balanced", label: "Balanced" },
  { value: "packed", label: "Packed" },
];

const INPUT =
  "mt-2 w-full rounded-xl border border-stone-200 px-4 py-3 outline-none transition focus:border-teal-600 focus:ring-4 focus:ring-teal-600/10";

function Segment<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition ${
            value === o.value
              ? "border-teal-700 bg-teal-700 text-white shadow"
              : "border-stone-200 bg-white text-stone-600 hover:border-teal-400"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function Home() {
  const router = useRouter();
  const [destination, setDestination] = useState("Kolkata, India");
  const [days, setDays] = useState(3);
  const [budget, setBudget] = useState<Budget>("mid");
  const [pace, setPace] = useState<Pace>("balanced");
  const [interests, setInterests] = useState("");
  const [remarks, setRemarks] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const interestList = interests.split(",").map((s) => s.trim()).filter(Boolean);

    if (interestList.length === 0 && remarks.trim() === "") {
      setError("Add at least one interest or a remark.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/itinerary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          destination,
          days,
          budget,
          pace,
          interests: interestList,
          remarks: remarks.trim(),
        }),
      });
      const text = await res.text();
      let data: { id?: string; error?: unknown };
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error("The planner returned an unexpected response. Please try again.");
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : "Please check your details and try again.",
        );
      }
      router.push(`/trip/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-gradient-to-b from-amber-50 via-white to-teal-50 px-6 py-16 text-stone-800">
      <div className="mx-auto max-w-xl">
        <p className="text-sm font-semibold uppercase tracking-widest text-teal-700">AI Travel Planner</p>
        <h1 className="mt-3 text-4xl font-bold leading-tight md:text-5xl">
          Plan your next trip in seconds
        </h1>
        <p className="mt-4 text-stone-600">
          Tell us what you love and how you like to travel. We build the plan around you.
        </p>

        <form
          onSubmit={handleSubmit}
          className="mt-10 space-y-7 rounded-3xl border border-stone-200 bg-white p-8 shadow-xl shadow-teal-900/5"
        >
          <label className="block">
            <span className="text-sm font-medium">Destination</span>
            <input
              className={INPUT}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="e.g. Lisbon, Portugal"
            />
          </label>

          <div className="grid grid-cols-2 gap-5">
            <label className="block">
              <span className="text-sm font-medium">Days</span>
              <input
                type="number"
                min={1}
                max={14}
                className={INPUT}
                value={days}
                onChange={(e) => setDays(Number(e.target.value))}
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">Interests</span>
              <input
                className={INPUT}
                value={interests}
                onChange={(e) => setInterests(e.target.value)}
                placeholder="food, clubbing, art"
              />
            </label>
          </div>

          <label className="block">
            <span className="text-sm font-medium">Remarks (your own words, any style)</span>
            <textarea
              rows={4}
              className={INPUT}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. I want to rest at my hotel in the day and go out at night. No temples."
            />
          </label>

          <div>
            <span className="text-sm font-medium">Budget</span>
            <div className="mt-2">
              <Segment options={BUDGETS} value={budget} onChange={setBudget} />
            </div>
          </div>

          <div>
            <span className="text-sm font-medium">Pace</span>
            <div className="mt-2">
              <Segment options={PACES} value={pace} onChange={setPace} />
            </div>
          </div>

          {error && (
            <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>
          )}

          <button
            disabled={loading}
            className="w-full rounded-xl bg-gradient-to-r from-teal-700 to-emerald-600 py-3.5 font-semibold text-white shadow-lg transition hover:shadow-xl disabled:opacity-60"
          >
            {loading ? "Finding places and planning… (up to a minute)" : "Plan my trip"}
          </button>
        </form>
      </div>
    </main>
  );
}