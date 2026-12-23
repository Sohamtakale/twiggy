import { trackOrder } from "@/domain/orders";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async ({ db, userId, params }) => trackOrder(db, userId, params.id));
