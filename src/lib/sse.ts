/** Streams JSON events to the browser with a keep-alive, and stops when the client leaves. */
export function eventStream(request: Request, run: (send: (data: unknown) => void, signal: AbortSignal) => Promise<void>): Response {
  const encoder = new TextEncoder();
  const gone = new AbortController();
  request.signal.addEventListener("abort", () => gone.abort());
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => { if (!gone.signal.aborted) { try { controller.enqueue(encoder.encode(text)); } catch { gone.abort(); } } };
      const ping = setInterval(() => write(": ping\n\n"), 15_000);
      try {
        await run((data) => write(`data: ${JSON.stringify(data)}\n\n`), gone.signal);
      } catch (error) {
        if (!gone.signal.aborted) { console.error(error); write(`data: ${JSON.stringify({ type: "error", message: "Something went wrong. Please try again." })}\n\n`); }
      } finally {
        clearInterval(ping);
        try { controller.close(); } catch { /* already closed by the client */ }
      }
    },
    cancel: () => gone.abort(),
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
