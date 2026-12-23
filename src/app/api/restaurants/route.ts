import { searchRestaurants } from "@/domain/search";
import { userRoute } from "@/lib/http";
import { searchQuery } from "@/lib/inputs";

export const GET = userRoute(async ({ db, userId, request }) =>
  searchRestaurants(db, userId, searchQuery.parse(Object.fromEntries(new URL(request.url).searchParams))));
