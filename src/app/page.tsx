import { and, asc, desc, eq, like, or } from "drizzle-orm";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GuestButton } from "@/components/GuestButton";
import { HeroPlate, MenuStage, type Example } from "@/components/Landing";
import { Photo } from "@/components/Photo";
import { ScrollFx } from "@/components/ScrollFx";
import { getDb } from "@/db/client";
import { dish, restaurant } from "@/db/schema";
import { appOrigin, getAuth } from "@/lib/auth";
import { splitName, type MenuDish } from "@/lib/dishes";

const ASKED = ["Mysore Masala Dosa", "Butter Chicken", "Gulab Jamun"];
const STRIP = ["Pani Puri", "Hyderabadi Chicken Biryani", "Rasmalai", "Vada Pav", "Dal Makhani", "Idli Sambar", "Butter Chicken", "Gulab Jamun", "Chole Bhature", "Medu Vada"];

const shown = (d: typeof dish.$inferSelect): MenuDish => ({
  id: d.id, name: d.name, price: d.price, vegType: d.vegType, spiceLevel: d.spiceLevel, allergens: d.allergens, rating: d.rating, etaMinutes: null, blocked: null,
});

/** Example requests answered with real dishes, so the page never shows a price that does not exist. */
async function visitorData() {
  const db = await getDb();
  const [place] = await db.select().from(restaurant).where(and(eq(restaurant.cuisine, "North Indian"), eq(restaurant.isOpen, true))).orderBy(desc(restaurant.rating), asc(restaurant.id)).limit(1);
  const [menu, options] = await Promise.all([
    place ? db.select().from(dish).where(eq(dish.restaurantId, place.id)).orderBy(asc(dish.id)) : [],
    db.select({ dish }).from(dish).innerJoin(restaurant, eq(dish.restaurantId, restaurant.id))
      .where(and(eq(restaurant.city, "Bengaluru"), eq(restaurant.isOpen, true), or(...ASKED.map((name) => like(dish.name, `${name}%`))))).orderBy(asc(dish.price)),
  ]);
  const find = (name: string, fits: (d: typeof dish.$inferSelect) => boolean) => options.find((o) => splitName(o.dish.name).base === name && fits(o.dish))?.dish;
  const examples: Example[] = [
    { say: "Butter chicken, no peanuts", reply: "No peanuts in this one.", dish: find("Butter Chicken", (d) => !d.allergens.includes("peanut")) },
    { say: "Kuch teekha, 300 ke andar", reply: "Spicy hai, aur budget ke andar.", dish: find("Mysore Masala Dosa", (d) => d.price <= 300 && d.spiceLevel >= 3) },
    { say: "Something sweet under ₹200", reply: "A sweet finish, inside your budget.", dish: find("Gulab Jamun", (d) => d.price < 200) },
  ].flatMap((e) => (e.dish ? [{ ...e, dish: shown(e.dish) }] : []));
  return { place, menu: menu.map(shown), examples };
}

export default async function Home() {
  if (await (await getAuth()).api.getSession({ headers: await headers() })) redirect("/chat");
  const { place, menu, examples } = await visitorData();
  return (
    <div className="landing">
      <ScrollFx />
      <header className="bar">
        <span className="brand">Twiggy</span>
        <Link className="button quiet" href="/login">Sign in</Link>
      </header>
      <main>
        <section className="hero">
          <div className="hero-text">
            <h1>Say it. Genie orders it.</h1>
            <p className="lead">Ask for dinner the way you would ask a friend. Genie checks your diet, allergies and budget, then waits for your yes.</p>
            <div className="row">
              <GuestButton />
              <Link className="button quiet" href="/login?new=1">Create an account</Link>
            </div>
          </div>
          <HeroPlate examples={examples} />
        </section>
        <section className="strip" data-scroll="pass" aria-label="Some of the dishes">
          <ul>{STRIP.map((name) => <li key={name}><Photo name={name} /><span>{name}</span></li>)}</ul>
        </section>
        {place && <MenuStage place={place} dishes={menu} />}
        <section className="promises">
          <h2 data-reveal>You always have the last word</h2>
          <ol>
            <li data-reveal><h3>You say what you want</h3><p>In English or Hinglish, typed or spoken. Genie searches real menus near you.</p></li>
            <li data-reveal><h3>You see the bill first</h3><p>Every dish, the total and your address. If anything changes, you see it again.</p></li>
            <li data-reveal><h3>You say yes</h3><p>Only then is it ordered. Above ₹2,000, Genie asks twice.</p></li>
          </ol>
        </section>
        <section className="dare" data-reveal>
          <h2>Think you can trick it?</h2>
          <div><p>Forge a yes. Hide an allergy. Poison a menu. Nine attacks run on the real server, and you can write your own.</p><Link className="button" href="/break">Break the Genie</Link></div>
        </section>
        <section className="connect" data-reveal>
          <div><h2>Already have an assistant?</h2><p>Point any MCP client at Twiggy. It gets your food rules, and it cannot change them.</p></div>
          <code>{appOrigin()}/mcp</code>
        </section>
      </main>
      <footer className="foot"><span className="brand">Twiggy</span><nav className="row"><Link href="/break">Break the Genie</Link><Link href="/credits">Photo credits</Link></nav></footer>
    </div>
  );
}
