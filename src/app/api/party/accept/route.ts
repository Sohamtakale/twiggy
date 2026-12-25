import { z } from "zod";
import { hostGroup } from "@/domain/group";
import { acceptParty, partyInput } from "@/domain/party";
import { readJson, userRoute } from "@/lib/http";

const body = z.object({ party: partyInput, replaceCart: z.boolean().default(false) });

/** Fills the cart from the plan. The user still sees the bill and says yes before anything is ordered. */
export const POST = userRoute(async ({ db, userId, request }) => {
  const { party, replaceCart } = body.parse(await readJson(request));
  const { cart } = await acceptParty(db, userId, party, replaceCart);
  return { cart, group: await hostGroup(db, userId) };
}, { loginOnly: true });
