import type { APIRoute } from "astro";
import { createGateway, streamText, Output } from "ai";
import { checkRateLimit } from "@vercel/firewall";
import { getChatCorpus, selectSources } from "@/lib/chat/corpus";
import {
  answerSchema,
  getStreamableText,
  localRateLimited,
  readBoundedJson,
  requestSchema,
  SYSTEM_PROMPT,
  validateAnswer,
} from "@/lib/chat/server";
import type { ChatStreamEvent } from "@/lib/chat/shared";

export const prerender = false;

const answerError =
  "I couldn't get an answer right now. Please try again shortly.";

function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (
    request.headers.get("origin") !== new URL(request.url).origin ||
    request.headers.get("sec-fetch-site") === "cross-site"
  ) {
    return json({ error: "Please open the chat on juan.md." }, 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return json({ error: "Expected a JSON request." }, 415);
  if (Number(request.headers.get("content-length")) > 32_000)
    return json({ error: "That message is too long." }, 413);

  let input;
  try {
    input = requestSchema.parse(await readBoundedJson(request));
  } catch {
    return json(
      { error: "Please send a shorter message (up to 1,000 characters)." },
      400,
    );
  }

  try {
    let limited: boolean;
    if (process.env.VERCEL === "1") {
      // Fail closed until the matching firewall rule has been configured.
      const rule = process.env.CHAT_RATE_LIMIT_ID;
      if (!rule)
        return json(
          { error: "The chat is not available yet. Please try again later." },
          503,
        );
      const result = await checkRateLimit(rule, { request, timeout: 3000 });
      if (result.error)
        return json(
          {
            error:
              "The chat is temporarily unavailable. Please try again later.",
          },
          503,
        );
      limited = result.rateLimited;
    } else {
      limited = localRateLimited(clientAddress);
    }
    if (limited)
      return json(
        { error: "Too many messages. Please wait a minute and try again." },
        429,
        { "Retry-After": "60" },
      );
  } catch {
    return json(
      { error: "The chat is temporarily unavailable. Please try again later." },
      503,
    );
  }

  const apiKey =
    process.env.AI_GATEWAY_API_KEY || import.meta.env.AI_GATEWAY_API_KEY;
  if (!apiKey && process.env.VERCEL !== "1")
    return json(
      {
        error:
          "The chat is not connected yet. You can still explore Juan's posts and projects.",
      },
      503,
    );

  try {
    const documents = selectSources(
      await getChatCorpus(),
      [
        ...input.history
          .filter((item) => item.role === "user")
          .map((item) => item.text),
        input.message,
      ].join(" "),
    );
    const gateway = createGateway(apiKey ? { apiKey } : {});
    const result = streamText({
      model: gateway(
        process.env.CHAT_MODEL ||
          import.meta.env.CHAT_MODEL ||
          "google/gemini-2.5-flash-lite",
      ),
      system: SYSTEM_PROMPT,
      prompt: JSON.stringify({
        sources: documents,
        history: input.history,
        question: input.message,
      }),
      output: Output.object({ schema: answerSchema }),
      maxOutputTokens: 1000,
      maxRetries: 0,
      // Avoid logging provider error payloads, which may contain request data.
      onError: () => {},
      abortSignal: AbortSignal.any([
        request.signal,
        AbortSignal.timeout(25_000),
      ]),
    });
    let previousText = "";
    const body = result.partialOutputStream
      .pipeThrough(
        new TransformStream({
          transform(partial, controller) {
            const text = getStreamableText(partial, documents);
            if (!text || text === previousText) return;
            previousText = text;
            const event: ChatStreamEvent = { type: "text", text };
            controller.enqueue(`${JSON.stringify(event)}\n`);
          },
          async flush(controller) {
            let event: ChatStreamEvent;
            try {
              event = {
                type: "answer",
                ...validateAnswer(await result.output, documents),
              };
            } catch {
              event = { type: "error", error: answerError };
            }
            controller.enqueue(`${JSON.stringify(event)}\n`);
          },
        }),
      )
      .pipeThrough(new TextEncoderStream());
    return new Response(body, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
      },
    });
  } catch {
    // Never return provider errors, prompts, credentials or user messages.
    return json({ error: answerError }, 503);
  }
};

export const ALL: APIRoute = () =>
  json({ error: "Method not allowed." }, 405, { Allow: "POST" });
