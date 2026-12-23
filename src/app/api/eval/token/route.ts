import { getDb } from "@/db/client";
import { createEvalUser, evalProfileInput } from "@/domain/profile";
import { issueToken } from "@/domain/tokens";
import { errorResponse, readJson } from "@/lib/http";
import { enforceLimit } from "@/lib/rate-limit";

/** Public by contract: gives automated tests a fresh user and its MCP bearer token. */
export async function POST(request: Request) {
  try {
    const db = await getDb();
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    await enforceLimit(db, `eval-token:${ip}`, 300, 60);
    const userId = await createEvalUser(db, evalProfileInput.parse(await readJson(request)));
    const { token } = await issueToken(db, userId, "eval");
    return Response.json({ token });
  } catch (error) {
    return errorResponse(error);
  }
}
