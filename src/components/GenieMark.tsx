import type { ToolEvent } from "@/agent/types";
import { LampArt } from "./Lamp";

/** Genie, beside each reply. It rocks and smokes while it works. */
export const GenieMark = ({ working }: { working: boolean }) => <span className={`genie-mark ${working ? "busy" : ""}`} aria-hidden="true"><LampArt /></span>;

/** What Genie is doing right now, from the tool calls as they happen. */
export function Working({ tools, rules }: { tools: ToolEvent[]; rules: string }) {
  return (
    <div className="working" role="status">
      <p className={tools.length ? "done" : "doing"}>{rules}</p>
      {tools.map((t) => <p key={t.id} className={t.status === "running" ? "doing" : "done"}>{t.label}{t.result && <small>{t.result}</small>}</p>)}
      {tools.length > 0 && tools.at(-1)!.status !== "running" && <p className="doing">Choosing what to tell you</p>}
    </div>
  );
}
