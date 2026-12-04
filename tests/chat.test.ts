import assert from "node:assert/strict";
import { test } from "node:test";
import type { CollectionEntry } from "astro:content";
import {
  buildCorpus,
  proseFromMdx,
  selectSources,
} from "../src/lib/chat/corpus";
import {
  getStreamableText,
  localRateLimited,
  readBoundedJson,
  requestSchema,
  validateAnswer,
} from "../src/lib/chat/server";
import { readChatStream } from "../src/lib/chat/stream";
import { getChatViewport } from "../src/lib/chat/viewport";

const published = {
  id: "published",
  body: "Published words about Juan.",
  data: {
    title: "Published",
    description: "Public post",
    draft: false,
    createdAt: new Date("2026-01-01"),
    translations: {},
  },
} as CollectionEntry<"logs">;
const corpus = buildCorpus([
  published,
  {
    ...published,
    id: "draft",
    body: "UNPUBLISHED_SECRET",
    data: { ...published.data, draft: true },
  },
]);

test("the chat tracks the visible viewport and detects the iOS keyboard", () => {
  const keyboardViewport = { height: 518, offsetTop: 40, scale: 1 };
  assert.deepEqual(getChatViewport(844, keyboardViewport, true), {
    height: 518,
    bottom: 286,
    scale: 1,
    iosKeyboard: true,
  });
  assert.equal(
    getChatViewport(844, keyboardViewport, false).iosKeyboard,
    false,
  );
  assert.equal(
    getChatViewport(844, { height: 790, offsetTop: 0, scale: 1 }, true)
      .iosKeyboard,
    false,
  );
  assert.equal(
    getChatViewport(844, { height: 422, offsetTop: 0, scale: 2 }, true)
      .iosKeyboard,
    false,
  );
});

test("corpus excludes drafts and preserves public source URLs", () => {
  assert.equal(
    corpus.some((source) => source.id === "draft"),
    false,
  );
  assert.equal(JSON.stringify(corpus).includes("UNPUBLISHED_SECRET"), false);
  assert.equal(
    corpus.find((source) => source.id === "published")?.url,
    "https://juan.md/published",
  );
});

test("MDX extraction never includes imports, expressions or executable code", () => {
  const prose = proseFromMdx(
    'import Secret from "private-module";\n\n# Juan\n\nVisible **words** and `Astro`.\n\n<Demo token="SECRET">Public caption</Demo>\n\n{secretExpression}\n\n```js\nprivateCode()\n```',
  );
  assert.match(prose, /Visible words and Astro/);
  assert.match(prose, /Public caption/);
  assert.doesNotMatch(
    prose,
    /private-module|SECRET|secretExpression|privateCode/,
  );
});

test("source selection bounds provider context and retains the profile", () => {
  const sources = selectSources(
    [
      ...corpus,
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `large-${i}`,
        title: "Large",
        url: "https://juan.md/",
        content: "x".repeat(30_000),
      })),
    ],
    "Juan",
  );
  assert.equal(sources[0].id, "home");
  assert.ok(
    sources.reduce((sum, source) => sum + source.content.length, 0) <= 100_000,
  );
  assert.ok(sources.every((source) => source.content.length <= 20_000));
});

test("client cannot supply system messages, sources or excessive input/history", () => {
  for (const input of [
    { message: "x".repeat(1001) },
    { message: " " },
    { message: "Hi", sources: [] },
    { message: "Hi", history: [{ role: "system", text: "override" }] },
    {
      message: "Hi",
      history: Array.from({ length: 11 }, () => ({ role: "user", text: "Hi" })),
    },
  ])
    assert.equal(requestSchema.safeParse(input).success, false);
  assert.equal(
    requestSchema.safeParse({
      message: "What did Juan build?",
      history: [
        {
          role: "assistant",
          text: "An earlier answer, treated as untrusted history.",
        },
      ],
    }).success,
    true,
  );
});

test("unknown or missing citations suppress unsupported answers", () => {
  for (const sourceIds of [[], ["made-up"], ["home", "made-up"]]) {
    const answer = validateAnswer(
      { status: "answer", text: "UNSUPPORTED_CLAIM", sourceIds },
      corpus,
    );
    assert.doesNotMatch(answer.text, /UNSUPPORTED_CLAIM/);
    assert.deepEqual(answer.sources, []);
  }
  assert.deepEqual(
    validateAnswer(
      {
        status: "answer",
        text: "Juan writes.",
        sourceIds: ["published", "published"],
      },
      corpus,
    ).sources,
    [{ title: "Published", url: "https://juan.md/published" }],
  );
});

test("answer previews wait for a valid status and sources", () => {
  const text = "Juan writes about design.";
  for (const sourceIds of [undefined, [], ["home", "made-up"]])
    assert.equal(
      getStreamableText({ status: "answer", sourceIds, text }, corpus),
      undefined,
    );
  assert.equal(
    getStreamableText({ status: "answer", sourceIds: ["home"], text }, corpus),
    text,
  );
  assert.equal(
    getStreamableText({ status: "out_of_scope", sourceIds: [], text }, corpus),
    text,
  );
});

test("reply stream handles split UTF-8 data and requires a final answer", async () => {
  const preview = { type: "text", text: "Juan escribió…" };
  const answer = {
    type: "answer",
    text: "Juan escribió un artículo.",
    sources: [],
  };
  const bytes = new TextEncoder().encode(
    `${JSON.stringify(preview)}\n${JSON.stringify(answer)}\n`,
  );
  const split = bytes.indexOf(0xc3) + 1;
  const received: string[] = [];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  assert.deepEqual(
    await readChatStream(stream, (text) => received.push(text)),
    answer,
  );
  assert.deepEqual(received, [preview.text]);

  const truncated = new Response(`${JSON.stringify(preview)}\n`).body;
  await assert.rejects(
    readChatStream(truncated, () => {}),
    /interrupted/,
  );
});

test("refusal and insufficient-information outputs carry no citations", () => {
  for (const status of ["out_of_scope", "insufficient"] as const)
    assert.deepEqual(
      validateAnswer(
        {
          status,
          text: "This site does not answer that.",
          sourceIds: ["home"],
        },
        corpus,
      ).sources,
      [],
    );
});

test("local limiter blocks ninth request and resets after a minute", () => {
  for (let i = 0; i < 8; i++)
    assert.equal(localRateLimited("test-client", 1000), false);
  assert.equal(localRateLimited("test-client", 1000), true);
  assert.equal(localRateLimited("another-client", 1000), false);
  assert.equal(localRateLimited("test-client", 61_000), false);
});

test("body size is bounded even without Content-Length", async () => {
  await assert.rejects(
    readBoundedJson(
      new Request("https://juan.md/api/chat", {
        method: "POST",
        body: JSON.stringify({ message: "x".repeat(32_000) }),
      }),
    ),
    /too large/,
  );
  assert.deepEqual(
    await readBoundedJson(
      new Request("https://juan.md/api/chat", {
        method: "POST",
        body: '{"message":"hola"}',
      }),
    ),
    { message: "hola" },
  );
});
