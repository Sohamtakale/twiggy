"use client";
import "leaflet/dist/leaflet.css";
import type { Map as LeafletMap, Marker } from "leaflet";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { Point } from "@/domain/geo";

/** A street map with one pin. Tap the map or drag the pin to move it. */
export function AddressMap({ at, pinned, onMove }: { at: Point; pinned: boolean; onMove: (p: Point) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const [failed, setFailed] = useState(false);
  const moved = useEffectEvent((p: Point) => onMove({ lat: p.lat, lng: p.lng }));
  const first = useEffectEvent(() => ({ at, zoom: pinned ? 16 : 12 }));

  useEffect(() => {
    let gone = false;
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      const start = first();
      const m = L.map(box.current, { scrollWheelZoom: false }).setView(start.at, start.zoom);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
      const icon = L.divIcon({ className: "map-pin", iconSize: [36, 46], iconAnchor: [18, 44], html: '<svg viewBox="0 0 36 46" aria-hidden="true"><path d="M18 44C10 31 3 25 3 16a15 15 0 0 1 30 0c0 9-7 15-15 28Z"/><circle cx="18" cy="16" r="6"/></svg>' });
      const marker = L.marker(start.at, { icon, draggable: true, autoPan: true, title: "Drag to your door", alt: "Delivery pin" }).addTo(m);
      marker.on("dragend", () => moved(marker.getLatLng()));
      m.on("click", (e) => moved(e.latlng));
      map.current = m; pin.current = marker;
    }).catch(() => setFailed(true));
    return () => { gone = true; map.current?.remove(); map.current = null; pin.current = null; };
  }, []);

  useEffect(() => {
    pin.current?.setLatLng([at.lat, at.lng]);
    map.current?.setView([at.lat, at.lng], pinned ? Math.max(16, map.current.getZoom()) : 12);
  }, [at.lat, at.lng, pinned]);

  if (failed) return <p className="muted">The map could not load. You can still type your address.</p>;
  // The inner box belongs to the map library, which adds its own classes to it.
  return <div className={`map ${pinned ? "pinned" : ""}`}><div className="map-box" ref={box} role="application" aria-label="Map. Tap where you are, or drag the pin." /></div>;
}
