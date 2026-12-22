# Twiggy Genie

Order food from any AI assistant, over MCP. Built for India AI Open, Round 2 (AI Engineer, Build).

Three pieces share one codebase and one origin: the Twiggy commerce API, a remote MCP server at `/mcp`,
and Genie, a web agent that uses the same MCP tools.

## Setup

Needs Node 22+ and pnpm. No Docker: without `DATABASE_URL`, a local Postgres (PGlite) is created in `.pglite/`.

```bash
pnpm install
cp .env.example .env.local
pnpm db:setup   # migrations and dataset, safe to run again
pnpm dev
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm build`.

## Feature status

| Feature | Status |
|---|---|
| Catalogue schema and seed | Done |
| Search, menu, cart, confirmation, order lifecycle (domain layer) | Done, tested |
| M1 Auth and profile | Not started |
| M2 Commerce REST API | Domain done, routes not started |
| M3 MCP server | Not started |
| M4 Genie agent | Not started |
| M5 Guardrails in code | Domain rules done, agent turn gate not started |
| M6 Evals | Not started |
