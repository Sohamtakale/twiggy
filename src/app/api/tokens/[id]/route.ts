import { revokeToken } from "@/domain/tokens";
import { userRoute } from "@/lib/http";

export const DELETE = userRoute<{ id: string }>(
  async ({ db, userId, params }) => ({ revoked: await revokeToken(db, userId, params.id) }),
  { loginOnly: true },
);
