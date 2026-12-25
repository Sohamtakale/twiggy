"use client";
/** The dish leaves its card and lands on the plate, so it is clear where it went. */
export function flyToCart(photo: HTMLImageElement | null) {
  if (!photo || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const seen = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].find((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.top < innerHeight && r.left < innerWidth; });
  const goal = seen(".cart .thali") ?? seen(".cart-toggle");
  if (!goal) return;
  const a = photo.getBoundingClientRect(), b = goal.getBoundingClientRect(), size = 92;
  const copy = photo.cloneNode() as HTMLImageElement;
  copy.className = "flying"; copy.alt = "";
  copy.style.left = `${a.left + a.width / 2 - size / 2}px`; copy.style.top = `${a.top + a.height / 2 - size / 2}px`;
  document.body.append(copy);
  const x = b.left + b.width / 2 - (a.left + a.width / 2), y = b.top + b.height / 2 - (a.top + a.height / 2);
  const flight = copy.animate([
    { transform: "scale(1.25)", opacity: 0.4 }, { transform: "scale(1)", opacity: 1, offset: 0.15 },
    { transform: `translate(${x * 0.55}px, ${Math.min(y, 0) * 0.55 - 90}px) scale(0.95) rotate(140deg)`, offset: 0.6 }, { transform: `translate(${x}px, ${y}px) scale(0.5) rotate(320deg)`, opacity: 0.9 },
  ], { duration: 760, easing: "cubic-bezier(0.4, 0, 0.3, 1)" });
  flight.onfinish = flight.oncancel = () => copy.remove();
}
