import { memberSearch } from "@/domain/group";
import { groupRoute } from "@/lib/http";
import { searchQuery } from "@/lib/inputs";

/** What a friend may choose from: every open restaurant that delivers to the host. */
export const GET = groupRoute(({ db, groupId, secret, request }) =>
  memberSearch(db, groupId, secret, searchQuery.parse(Object.fromEntries(new URL(request.url).searchParams))));
