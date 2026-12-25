import Link from "next/link";
import { Thali } from "@/components/Thali";

export default function NotFound() {
  return (
    <main className="narrow lost">
      <Link className="brand" href="/">Twiggy</Link>
      <Thali items={[]} />
      <h1>This plate is empty</h1>
      <p className="lead">There is no page at this address. It may have moved, or the link has a typo.</p>
      <Link className="button" href="/">Take me to the food</Link>
    </main>
  );
}
