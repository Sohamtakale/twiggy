import type { ToolEvent } from "@/agent/types";

/** The steps Genie took, which anyone can open. */
export function Trace({ tools, live }: { tools: ToolEvent[]; live: boolean }) {
  const current = tools.at(-1)!;
  return (
    <details className="trace">
      <summary>{live && current.status === "running" ? `${current.label}…` : `${tools.length} step${tools.length > 1 ? "s" : ""}`}</summary>
      <ol>{tools.map((t) => (
        <li key={t.id} className={t.status}><span>{t.label}</span>{t.result && <span className="muted">{t.result}</span>}<code>{t.name}{t.ms !== undefined && `, ${t.ms} ms`}</code></li>))}</ol>
    </details>
  );
}
