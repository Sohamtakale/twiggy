import { issueToken, listTokens } from "@/domain/tokens";
import { readJson, userRoute } from "@/lib/http";
import { tokenBody } from "@/lib/inputs";

export const GET = userRoute(async ({ db, userId }) => ({ tokens: await listTokens(db, userId) }), { loginOnly: true });
export const POST = userRoute(
  async ({ db, userId, request }) => issueToken(db, userId, tokenBody.parse(await readJson(request)).label),
  { loginOnly: true },
);
