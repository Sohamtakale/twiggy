import { joinGroup, memberInput, viewGroup } from "@/domain/group";
import { groupRoute, readJson } from "@/lib/http";
import { enforceLimit } from "@/lib/rate-limit";

export const GET = groupRoute(({ db, groupId, secret }) => viewGroup(db, groupId, secret));

/** Joins without an account. The cookie works for this group only. */
export const POST = groupRoute(async ({ db, groupId, ip, request, setSecret }) => {
  await enforceLimit(db, `group-join:${ip}`, 30, 60);
  const secret = await joinGroup(db, groupId, memberInput.parse(await readJson(request)));
  setSecret(secret);
  return viewGroup(db, groupId, secret);
});
