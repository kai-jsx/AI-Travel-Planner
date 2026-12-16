export type Candidate = {
  name: string;
  category: string;
  lat?: number;
  lng?: number;
};

// TEMPORARY: replace with OpenStreetMap / Overpass discovery and status filtering.
export async function getCandidates(city: string): Promise<Candidate[]> {
  return [
    { name: "Fushimi Inari Taisha", category: "temple" },
    { name: "Kinkaku-ji", category: "temple" },
    { name: "Arashiyama Bamboo Grove", category: "park" },
    { name: "Nishiki Market", category: "market" },
    { name: "Gion District", category: "neighborhood" },
    { name: "Kyoto National Museum", category: "museum" },
    { name: "Philosopher's Path", category: "walk" },
    { name: "Kiyomizu-dera", category: "temple" },
  ];
}