import { memberSearch } from "@/domain/group";
import { groupRoute } from "@/lib/http";
import { searchQuery } from "@/lib/inputs";

/** What a friend may choose from: every open restaurant until the group has one, then only that one. */
export const GET = groupRoute(({ db, groupId, secret, request }) =>
  memberSearch(db, groupId, secret, searchQuery.parse(Object.fromEntries(new URL(request.url).searchParams))));
