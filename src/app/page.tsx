import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { GuestButton } from "@/components/GuestButton";
import { VegMark } from "@/components/DishCards";
import { appOrigin, getAuth } from "@/lib/auth";

export default async function Home() {
  if (await (await getAuth()).api.getSession({ headers: await headers() })) redirect("/chat");
  return (
    <div className="landing">
      <header className="bar">
        <span className="brand">Twiggy</span>
        <Link className="button quiet" href="/login">Sign in</Link>
      </header>
      <main>
        <section className="hero">
          <div>
            <h1>Say it. Genie orders it.</h1>
            <p className="lead">Ask for dinner the way you would ask a friend. Genie checks your diet, allergies and budget, then waits for your yes.</p>
            <div className="row">
              <GuestButton />
              <Link className="button quiet" href="/login?new=1">Create an account</Link>
            </div>
          </div>
          <div className="sample" aria-label="Example conversation">
            <p className="bubble user">Kuch teekha mangwao, 300 ke andar. No peanuts.</p>
            <p className="bubble genie">Mysore Masala Dosa add kar diya, spicy hai aur 20 minute mein aa jayega.</p>
            <div className="ticket">
              <div className="ticket-line"><span><VegMark type="veg" /> Mysore Masala Dosa</span><b>₹272</b></div>
              <div className="ticket-total"><span>Peanut dishes were left out</span><span style={{ whiteSpace: "nowrap" }}>20 min</span></div>
            </div>
          </div>
        </section>
        <section className="facts">
          <div><h2>Allergies are a hard stop</h2><p>The server refuses unsafe dishes, whatever a chat or a restaurant description says.</p></div>
          <div><h2>Nothing is ordered without you</h2><p>You see the full summary first. Above ₹2,000, Genie asks twice.</p></div>
          <div><h2>Works in your assistant too</h2><p>Connect Claude, Cursor or any MCP client to <code>{appOrigin()}/mcp</code>.</p></div>
        </section>
      </main>
    </div>
  );
}
