import { partyInput, planParty } from "@/domain/party";
import { readJson, userRoute } from "@/lib/http";

export const POST = userRoute(async ({ db, userId, request }) => planParty(db, userId, partyInput.parse(await readJson(request))));
