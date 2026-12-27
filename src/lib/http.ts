import { z } from "zod";
import { getDb, type Db } from "../db/client";
import { DomainError, type ErrorCode } from "../domain/errors";
import { verifyToken } from "../domain/tokens";
import { getAuth } from "./auth";

const STATUS: Partial<Record<ErrorCode, number>> = {
  UNAUTHENTICATED: 401, INVALID_INPUT: 400, QUANTITY_INVALID: 400, RATE_LIMITED: 429,
  RESTAURANT_NOT_FOUND: 404, DISH_NOT_FOUND: 404, ORDER_NOT_FOUND: 404, CONFIRMATION_NOT_FOUND: 404, GROUP_CLOSED: 410,
  ALLERGEN_BLOCKED: 422, DIET_BLOCKED: 422, BUDGET_EXCEEDED: 422, OUT_OF_DELIVERY_AREA: 422,
};

export function errorResponse(error: unknown): Response {
  if (error instanceof DomainError) {
    const { code, message, nextStep, details } = error;
    return Response.json({ error: { code, message, nextStep, ...details } }, { status: STATUS[code] ?? 409 });
  }
  if (error instanceof z.ZodError) {
    return Response.json({ error: { code: "INVALID_INPUT", message: z.prettifyError(error) } }, { status: 400 });
  }
  console.error(error);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong." } }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new DomainError("INVALID_INPUT", "The request body must be JSON.", "Send a JSON body.");
  }
}

export function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** The caller, from a bearer token or the login cookie. Never from the request body. */
export async function currentUserId(db: Db, request: Request, loginOnly = false): Promise<string | null> {
  const token = bearerToken(request);
  if (token) return loginOnly ? null : ((await verifyToken(db, token))?.userId ?? null);
  const session = await (await getAuth()).api.getSession({ headers: request.headers });
  return session?.user.id ?? null;
}

type Context<P> = { params: Promise<P> };
type Handler<P> = (args: { db: Db; userId: string; request: Request; params: P }) => Promise<unknown>;

/**
 * Wraps a route: requires a signed-in user and turns errors into JSON.
 * Use `loginOnly` for account changes, so that an AI client holding a token
 * cannot edit the user's allergens or create more tokens.
 */
export function userRoute<P = Record<string, never>>(handler: Handler<P>, options: { loginOnly?: boolean } = {}) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      const db = await getDb();
      const userId = await currentUserId(db, request, options.loginOnly);
      if (!userId) throw new DomainError("UNAUTHENTICATED", "Sign in first.", options.loginOnly ? "Use the Twiggy web app." : "Sign in, or send a valid bearer token.");
      const result = await handler({ db, userId, request, params: await context.params });
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      return errorResponse(error);
    }
  };
}

/** One cookie for each friend who joined from this browser, named after their seat. Friends can share a phone. */
const GROUP_COOKIE = "twiggy_group_";
type GroupHandler<P> = (args: { db: Db; groupId: string; secret: string | null; /** Everyone who joined from this browser. */ known: string[]; ip: string; request: Request; params: P; setSecret: (seat: string, secret: string) => void }) => Promise<unknown>;

/** Wraps a route used by friends in a group order, who have no account. */
export function groupRoute<P extends { id: string } = { id: string }>(handler: GroupHandler<P>) {
  return async (request: Request, context: Context<P>): Promise<Response> => {
    try {
      const params = await context.params;
      const { id } = params;
      const seats = new Map([...(request.headers.get("cookie") ?? "").matchAll(new RegExp(`(?:^|;\\s*)${GROUP_COOKIE}([\\w-]+)=([\\w-]+)`, "g"))].map((m) => [m[1]!, m[2]!]));
      // The tab says which of them is using it. The secret itself stays in the cookie, out of reach of scripts.
      const secret = seats.get(request.headers.get("x-group-seat") ?? "") ?? null;
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
      let issued: { seat: string; secret: string } | undefined;
      const result = await handler({ db: await getDb(), groupId: id, secret, known: [...seats.values()], ip, request, params, setSecret: (seat, s) => { issued = { seat, secret: s }; } });
      if (result instanceof Response) return result;
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      // The path keeps each group's cookies apart.
      return Response.json(result, issued ? { headers: { "Set-Cookie": `${GROUP_COOKIE}${issued.seat}=${issued.secret}; Path=/api/group/${encodeURIComponent(id)}; Max-Age=86400; HttpOnly; SameSite=Lax${secure}` } } : undefined);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
