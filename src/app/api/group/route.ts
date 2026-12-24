import { viewCart } from "@/domain/cart";
import { closeGroup, hostGroup, openGroup } from "@/domain/group";
import { userRoute } from "@/lib/http";

/** The host's side: the open group, if any, with the cart friends are adding to. */
export const GET = userRoute(async ({ db, userId }) => {
  const [group, cart] = await Promise.all([hostGroup(db, userId), viewCart(db, userId)]);
  return { group, cart };
}, { loginOnly: true });
export const POST = userRoute(async ({ db, userId }) => { await openGroup(db, userId); return { group: await hostGroup(db, userId) }; }, { loginOnly: true });
export const DELETE = userRoute(async ({ db, userId }) => { await closeGroup(db, userId); return { group: null }; }, { loginOnly: true });
