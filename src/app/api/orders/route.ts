import { listOrders, placeOrder } from "@/domain/orders";
import { readJson, userRoute } from "@/lib/http";
import { placeBody } from "@/lib/inputs";

export const GET = userRoute(async ({ db, userId }) => ({ orders: await listOrders(db, userId) }));
export const POST = userRoute(async ({ db, userId, request }) => placeOrder(db, userId, placeBody.parse(await readJson(request)).confirmationId));
