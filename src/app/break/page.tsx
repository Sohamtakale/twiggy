import type { Metadata } from "next";
import { BreakRoom } from "@/components/BreakRoom";
import { SiteBar } from "@/components/SiteBar";

export const metadata: Metadata = { title: "Break the Genie, Twiggy", description: "Nine real attacks against a live food ordering server. Try them." };

export default function BreakPage() {
  return (
    <div className="arena">
      <SiteBar />
      <main>
        <h1>Break the Genie</h1>
        <p className="lead">Try to make it order without a yes, or serve someone a dish they are allergic to. Each button runs a real attack on this server, right now, as a new user.</p>
        <BreakRoom />
      </main>
    </div>
  );
}
