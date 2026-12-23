import { previewOrder } from "@/domain/orders";
import { readJson, userRoute } from "@/lib/http";
import { limitsBody } from "@/lib/inputs";

export const POST = userRoute(async ({ db, userId, request }) => previewOrder(db, userId, limitsBody.parse(await readJson(request))));
