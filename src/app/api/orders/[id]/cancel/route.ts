import { cancelOrder } from "@/domain/orders";
import { userRoute } from "@/lib/http";

export const POST = userRoute<{ id: string }>(async ({ db, userId, params }) => cancelOrder(db, userId, params.id));
