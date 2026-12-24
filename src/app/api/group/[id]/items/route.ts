import { setGroupItem, viewGroup } from "@/domain/group";
import { groupRoute, readJson } from "@/lib/http";
import { groupItemBody } from "@/lib/inputs";
import { enforceLimit } from "@/lib/rate-limit";

export const PUT = groupRoute(async ({ db, groupId, secret, ip, request }) => {
  await enforceLimit(db, `group-item:${ip}`, 120, 60);
  await setGroupItem(db, groupId, secret, groupItemBody.parse(await readJson(request)));
  return viewGroup(db, groupId, secret);
});
