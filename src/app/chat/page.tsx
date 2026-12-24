import { redirect } from "next/navigation";
import { latestThread } from "@/agent/chat";
import { Chat } from "@/components/Chat";
import { getDb } from "@/db/client";
import { viewCart } from "@/domain/cart";
import { currentMoment } from "@/domain/moment";
import { findProfile } from "@/domain/profile";
import { toSnake } from "@/lib/case";
import { requireUser } from "@/lib/session";
import type { Cart } from "@/agent/types";

export default async function ChatPage() {
  const user = await requireUser();
  const db = await getDb();
  const profile = await findProfile(db, user.id);
  if (!profile) redirect("/profile?first=1");
  const [thread, cart, moment] = await Promise.all([latestThread(db, user.id), viewCart(db, user.id), currentMoment(profile.city)]);
  return (
    <Chat initial={thread} initialCart={toSnake(cart) as Cart} moment={moment}
      profile={{ diet: profile.diet, allergens: profile.allergens, city: profile.city }} />
  );
}
