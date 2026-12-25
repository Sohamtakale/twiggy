"use client";

class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}
export const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

/** An ended session cannot be fixed on the page, so go to sign in. Friends in a group order have no account. */
export function leaveIfSignedOut(status: number, code: unknown, path: string) {
  if (status === 401 && code === "UNAUTHENTICATED" && !path.startsWith("/api/group/")) location.assign("/login?ended=1");
}

/** Calls our API and throws the server's own message when it refuses. */
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    leaveIfSignedOut(res.status, data?.error?.code, path);
    throw new ApiError(data?.error?.message ?? data?.message ?? "Something went wrong. Please try again.", data?.error?.code);
  }
  return data as T;
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");
