"use client";
import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

type Stop = { name: string; lat: number; lng: number; dayNumber: number };

export default function TripMap({ stops }: { stops: Stop[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current || stops.length === 0) return;
    let cancelled = false;
    let map: import("leaflet").Map | undefined;

    // Leaflet touches the window, so load it only in the browser
    import("leaflet").then((L) => {
      if (cancelled || !ref.current) return;
      map = L.map(ref.current).setView([stops[0].lat, stops[0].lng], 12);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);

      const bounds = L.latLngBounds([]);
      stops.forEach((s) => {
        const icon = L.divIcon({
          className: "",
          html: `<div class="pin">${s.dayNumber}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        L.marker([s.lat, s.lng], { icon }).bindPopup(s.name).addTo(map!);
        bounds.extend([s.lat, s.lng]);
      });
      map.fitBounds(bounds, { padding: [40, 40] });
    });

    return () => {
      cancelled = true;
      map?.remove();
    };
  }, [stops]);

  if (stops.length === 0) {
    return (
      <div className="flex h-[520px] items-center justify-center rounded-2xl bg-stone-50 text-stone-500">
        Map unavailable for this trip.
      </div>
    );
  }

  return <div ref={ref} className="h-[520px] w-full rounded-2xl" />;
}