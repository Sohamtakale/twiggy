import { reorder } from "@/domain/orders";
import { readJson, userRoute } from "@/lib/http";
import { againBody } from "@/lib/inputs";

/** Puts a past order back in the cart. Nothing is ordered: the user still sees a new bill and says yes. */
export const POST = userRoute<{ id: string }>(async ({ db, userId, request, params }) =>
  reorder(db, userId, params.id, againBody.parse(await readJson(request)).replaceCart));
