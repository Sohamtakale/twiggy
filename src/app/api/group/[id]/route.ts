import { joinGroup, joinInput, viewGroup } from "@/domain/group";
import { groupRoute, readJson } from "@/lib/http";
import { enforceLimit } from "@/lib/rate-limit";

export const GET = groupRoute(({ db, groupId, secret, known }) => viewGroup(db, groupId, secret, known));

/** Joins without an account. The cookie works for this group only. */
export const POST = groupRoute(async ({ db, groupId, ip, request, setSecret }) => {
  await enforceLimit(db, `group-join:${ip}`, 30, 60);
  const secret = await joinGroup(db, groupId, joinInput.parse(await readJson(request)));
  const view = await viewGroup(db, groupId, secret);
  setSecret(view.me!.id, secret);
  return view;
});
