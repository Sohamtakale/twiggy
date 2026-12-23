import { getDb } from "@/db/client";
import { handleMcp } from "@/mcp/handler";

export const maxDuration = 60;

const handler = async (request: Request) => handleMcp(await getDb(), request);
export { handler as GET, handler as POST, handler as DELETE, handler as OPTIONS };
