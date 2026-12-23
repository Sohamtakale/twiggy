import Link from "next/link";
import { ProfileForm } from "@/components/ProfileForm";
import { SignOut } from "@/components/SignOut";
import { TokenPanel } from "@/components/TokenPanel";
import { getDb } from "@/db/client";
import { listOrders } from "@/domain/orders";
import { findProfile } from "@/domain/profile";
import { appOrigin } from "@/lib/auth";
import { requireUser } from "@/lib/session";

export default async function ProfilePage() {
  const user = await requireUser();
  const db = await getDb();
  const [profile, orders] = await Promise.all([findProfile(db, user.id), listOrders(db, user.id, 10)]);
  return (
    <main className="narrow">
      <header className="bar flush">
        <Link className="brand" href="/">Twiggy</Link>
        <SignOut />
      </header>
      <h1>{profile ? "Your profile" : "Tell Genie how you eat"}</h1>
      {!profile && <p className="lead">These rules are applied to every search and every order.</p>}
      <ProfileForm profile={profile && {
        diet: profile.diet, allergens: profile.allergens, city: profile.city, addressLine: profile.addressLine, budget: profile.budget,
      }} />
      {profile && (
        <>
          <TokenPanel endpoint={`${appOrigin()}/mcp`} />
          <section className="panel">
            <h2>Past orders</h2>
            {orders.length === 0 ? <p className="muted">Your orders will appear here.</p> : (
              <ul className="list">{orders.map((o) => (
                <li key={o.orderId}><span>{o.restaurant}<small>{o.placedAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</small></span><b>₹{o.total}</b></li>
              ))}</ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
