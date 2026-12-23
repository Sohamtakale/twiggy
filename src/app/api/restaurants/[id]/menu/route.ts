import { getMenu } from "@/domain/search";
import { userRoute } from "@/lib/http";

export const GET = userRoute<{ id: string }>(async ({ db, userId, params }) => getMenu(db, userId, params.id));
