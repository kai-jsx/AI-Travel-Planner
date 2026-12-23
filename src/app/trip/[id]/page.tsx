import Link from "next/link";
import { notFound } from "next/navigation";
import { supabase } from "@/lib/supabase";
import TripMap from "@/components/TripMap";
import ShareButton from "@/components/ShareButton";
import { connection } from "next/server";

type Photo = { url: string; thumbUrl: string; credit: string; license: string; pageUrl: string };
type Place = { lat: number; lng: number; category: string; photo: Photo | null };
type Activity = { time: string; placeName: string; durationMinutes: number; description: string; estimatedCost: string };
type Day = { dayNumber: number; theme: string; activities: Activity[] };
type StoredItinerary = { destination: string; days: Day[]; places?: Record<string, Place> };

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-white/15 px-3 py-1 text-sm capitalize backdrop-blur">{children}</span>;
}

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  await connection(); // ensure the database connection is established before proceeding
  const { id } = await params;
  const { data: trip } = await supabase
    .from("trips")
    .select("id, created_at, destination, request, itinerary")
    .eq("id", id)
    .maybeSingle();

  if (!trip) notFound();

  const itin = trip.itinerary as StoredItinerary;
  const info = trip.request as { days: number; budget: string; pace: string; interests: string[] };
  const places = itin.places ?? {};

  const mapStops = itin.days.flatMap((d) =>
    d.activities
      .filter((a) => places[a.placeName])
      .map((a) => ({
        name: a.placeName,
        dayNumber: d.dayNumber,
        lat: places[a.placeName].lat,
        lng: places[a.placeName].lng,
      })),
  );

  return (
    <main className="min-h-screen bg-gradient-to-b from-amber-50 via-white to-teal-50 text-stone-800">
      <header className="bg-gradient-to-r from-teal-800 to-emerald-600 text-white">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <Link href="/" className="text-sm text-teal-100 hover:text-white">
            ← Plan another trip
          </Link>
          <p className="mt-8 text-sm uppercase tracking-widest text-teal-100">Your trip</p>
          <h1 className="mt-2 text-4xl font-bold md:text-5xl">{itin.destination}</h1>
          <div className="mt-5 flex flex-wrap gap-2">
            <Chip>{itin.days.length} days</Chip>
            <Chip>{info.pace}</Chip>
            <Chip>{info.budget}</Chip>
            {info.interests.map((i) => (
              <Chip key={i}>{i}</Chip>
            ))}
          </div>
          <div className="mt-8">
            <ShareButton />
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-10 px-6 py-12 lg:grid-cols-[1fr_440px]">
        <div className="space-y-12">
          {itin.days.map((day) => (
            <section key={day.dayNumber}>
              <div className="mb-6 flex items-center gap-4">
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-700 text-lg font-bold text-white shadow">
                  {day.dayNumber}
                </span>
                <div>
                  <p className="text-xs uppercase tracking-widest text-teal-700">Day {day.dayNumber}</p>
                  <h2 className="text-2xl font-semibold">{day.theme}</h2>
                </div>
              </div>

              <ol className="ml-6 space-y-6 border-l-2 border-teal-200 pl-8">
                {day.activities.map((a, i) => {
                  const place = places[a.placeName];
                  return (
                    <li key={i} className="relative">
                      <span className="absolute -left-[41px] top-6 h-4 w-4 rounded-full border-4 border-white bg-amber-400 shadow" />
                      <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm transition hover:shadow-md">
                        {place?.photo && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                            src={place.photo.thumbUrl}
                            alt={a.placeName}
                            className="h-52 w-full object-cover"
                        />
                        )}
                        <div className="p-5">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="rounded-md bg-stone-900 px-2 py-0.5 font-mono text-white">
                              {a.time}
                            </span>
                            <span className="text-stone-500">
                              {a.durationMinutes} min · {a.estimatedCost}
                            </span>
                          </div>
                          <h3 className="mt-3 text-lg font-semibold">{a.placeName}</h3>
                          <p className="mt-1 leading-relaxed text-stone-600">{a.description}</p>
                          {place?.photo && (
                            <p className="mt-4 text-xs text-stone-400">
                              Photo:{" "}
                              <a href={place.photo.pageUrl} target="_blank" rel="noreferrer" className="underline">
                                {place.photo.credit}
                              </a>{" "}
                              · {place.photo.license}
                            </p>
                          )}
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="rounded-3xl border border-stone-200 bg-white p-3 shadow-sm">
            <TripMap stops={mapStops} />
          </div>
        </aside>
      </div>
    </main>
  );
}