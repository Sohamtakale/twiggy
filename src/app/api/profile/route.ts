import { findProfile, profileInput, saveProfile } from "@/domain/profile";
import { readJson, userRoute } from "@/lib/http";

export const GET = userRoute(async ({ db, userId }) => ({ profile: await findProfile(db, userId) }));
export const PUT = userRoute(async ({ db, userId, request }) => ({
  profile: await saveProfile(db, userId, profileInput.parse(await readJson(request))),
}), { loginOnly: true });
