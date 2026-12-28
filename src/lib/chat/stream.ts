import type { ChatStreamEvent } from "./shared";

export async function readChatStream(
  body: ReadableStream<Uint8Array> | null,
  onText: (text: string) => void,
) {
  const interrupted = "The response was interrupted. Please try again.";
  if (!body) throw new Error(interrupted);

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error(interrupted);
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line) as ChatStreamEvent;
        if (event.type === "text") onText(event.text);
        if (event.type === "answer") return event;
        if (event.type === "error") throw new Error(event.error);
      }
    }
  } finally {
    // Cancel if the caller got a final event before the connection closed.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
