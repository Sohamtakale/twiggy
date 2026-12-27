import type { Db } from "@/db/client";
import { viewCart } from "@/domain/cart";
import { closeGroup, hostGroup, openGroup, removeFriendsItem } from "@/domain/group";
import { readJson, userRoute } from "@/lib/http";
import { friendsItemBody, groupBody } from "@/lib/inputs";

const hostView = async (db: Db, userId: string) => {
  const [group, cart] = await Promise.all([hostGroup(db, userId), viewCart(db, userId)]);
  return { group, cart };
};

/** The host's side: the open group, if any, with the cart friends are adding to. */
export const GET = userRoute(({ db, userId }) => hostView(db, userId), { loginOnly: true });
/** Takes out a dish a friend added. */
export const PATCH = userRoute(async ({ db, userId, request }) => {
  await removeFriendsItem(db, userId, friendsItemBody.parse(await readJson(request)));
  return hostView(db, userId);
}, { loginOnly: true });
/** Creates the group and its link. */
export const POST = userRoute(async ({ db, userId, request }) => { await openGroup(db, userId, groupBody.parse(await readJson(request)).people); return { group: await hostGroup(db, userId) }; }, { loginOnly: true });
export const DELETE = userRoute(async ({ db, userId }) => { await closeGroup(db, userId); return hostView(db, userId); }, { loginOnly: true });
