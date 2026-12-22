// Deliberately skips the database so uptime checks do not keep Neon awake.
export function GET() {
  return Response.json({ ok: true, service: "twiggy-genie" });
}
