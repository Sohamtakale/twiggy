import { createMcpHandler, type AuthInfo } from "@modelcontextprotocol/server";
import type { Db } from "../db/client";
import { verifyToken } from "../domain/tokens";
import { bearerToken } from "../lib/http";
import { createGroupServer, type Guest } from "./group-server";
import { createTwiggyServer } from "./server";

const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: access needs a bearer token, never a cookie
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "*, Authorization",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

/** Serves one MCP request as a user who has already been authenticated. */
export function serveMcp(db: Db, userId: string, request: Request, authInfo?: AuthInfo): Promise<Response> {
  return createMcpHandler(() => createTwiggyServer(db, userId)).fetch(request, { authInfo });
}

/** Serves a friend's Genie in a group order. Reached only from inside this app, never from /mcp. */
export function serveGroupMcp(db: Db, guest: Guest, request: Request): Promise<Response> {
  return createMcpHandler(() => createGroupServer(db, guest)).fetch(request);
}

/** Authenticates the bearer token, then serves the request as that user. */
export async function handleMcp(db: Db, request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return withCors(new Response(null, { status: 204 }));
  const token = bearerToken(request);
  const identity = token ? await verifyToken(db, token) : null;
  if (!token || !identity) {
    return withCors(Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Send a valid Twiggy bearer token. Create one on your profile page." } },
      { status: 401, headers: { "WWW-Authenticate": `Bearer realm="twiggy"${token ? ', error="invalid_token"' : ""}` } },
    ));
  }
  return withCors(await serveMcp(db, identity.userId, request, {
    token, clientId: identity.id, scopes: [], expiresAt: Math.floor(identity.expiresAt.getTime() / 1000),
  }));
}
