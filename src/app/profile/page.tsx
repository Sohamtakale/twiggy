import Link from "next/link";
import { PastOrders } from "@/components/PastOrders";
import { ProfileForm } from "@/components/ProfileForm";
import { SignOut } from "@/components/SignOut";
import { TokenPanel } from "@/components/TokenPanel";
import { getDb } from "@/db/client";
import type { City } from "@/domain/geo";
import { listOrders } from "@/domain/orders";
import { findProfile } from "@/domain/profile";
import { tasteData } from "@/domain/taste";
import { appOrigin } from "@/lib/auth";
import { requireUser } from "@/lib/session";

export default async function ProfilePage() {
  const user = await requireUser();
  const db = await getDb();
  const [profile, orders, taste] = await Promise.all([findProfile(db, user.id), listOrders(db, user.id, 10), tasteData(db)]);
  return (
    <ProfileForm taste={taste} profile={profile && {
      diet: profile.diet, allergens: profile.allergens, city: profile.city as City, addressLine: profile.addressLine, lat: profile.lat, lng: profile.lng, budget: profile.budget,
    }} intro={<>
      <header className="bar flush">
        <Link className="brand" href="/">Twiggy</Link>
        <nav className="row">{profile && <Link href="/chat">Chat</Link>}<SignOut /></nav>
      </header>
      <h1>{profile ? "Your profile" : "Tell Genie how you eat"}</h1>
      <p className="lead">Pick once. Genie applies it to every search and every order.</p>
    </>}>
      {profile && (
        <>
          <TokenPanel endpoint={`${appOrigin()}/mcp`} />
          <section className="panel">
            <h2>Past orders</h2>
            <PastOrders orders={orders.map((o) => ({ orderId: o.orderId, restaurant: o.restaurant, total: o.total, day: o.placedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }) }))} />
          </section>
        </>
      )}
    </ProfileForm>
  );
}
