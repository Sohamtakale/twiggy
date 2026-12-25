import { photoOf } from "@/lib/dishes";

/** A photo of the kind of dish, not of this restaurant's plate. The name is always written next to it. */
export function Photo({ name, small, className = "" }: { name: string; small?: boolean; className?: string }) {
  return <img className={`photo ${className}`} src={photoOf(name, small)} alt="" loading="lazy" decoding="async" width={small ? 240 : 800} height={small ? 240 : 800} />;
}
