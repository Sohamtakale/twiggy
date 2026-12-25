import { redirect } from "next/navigation";
import { latestThread } from "@/agent/chat";
import { seeingModels } from "@/agent/snap";
import { hasVoice } from "@/agent/voice";
import { Chat } from "@/components/Chat";
import { getDb } from "@/db/client";
import { viewCart } from "@/domain/cart";
import { currentMoment } from "@/domain/moment";
import { findProfile } from "@/domain/profile";
import { toSnake } from "@/lib/case";
import { requireUser } from "@/lib/session";
import type { Cart } from "@/agent/types";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ review?: string; skipped?: string }> }) {
  const user = await requireUser();
  const db = await getDb();
  const profile = await findProfile(db, user.id);
  if (!profile) redirect("/profile?first=1");
  const [thread, cart, moment] = await Promise.all([latestThread(db, user.id), viewCart(db, user.id), currentMoment(profile.city)]);
  const { review, skipped } = await searchParams;
  return (
    <Chat naturalVoice={hasVoice()} canSnap={seeingModels().length > 0} review={review === "1"} skipped={skipped?.slice(0, 300)} initial={thread} initialCart={toSnake(cart) as Cart} moment={moment}
      profile={{ diet: profile.diet, allergens: profile.allergens, city: profile.city }} />
  );
}
