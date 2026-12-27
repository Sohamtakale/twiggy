import { memberMenu } from "@/domain/group";
import { groupRoute } from "@/lib/http";

export const GET = groupRoute<{ id: string; restaurantId: string }>(({ db, groupId, secret, params }) => memberMenu(db, groupId, secret, params.restaurantId));
