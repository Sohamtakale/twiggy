import { addToCart, updateCartItem, viewCart } from "@/domain/cart";
import { readJson, userRoute } from "@/lib/http";
import { addBody, updateBody } from "@/lib/inputs";

export const GET = userRoute(async ({ db, userId }) => viewCart(db, userId));
export const POST = userRoute(async ({ db, userId, request }) => addToCart(db, userId, addBody.parse(await readJson(request))));
export const PATCH = userRoute(async ({ db, userId, request }) => updateCartItem(db, userId, updateBody.parse(await readJson(request))));
