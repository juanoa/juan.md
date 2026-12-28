# juan.md

Personal website built with Astro, MDX, React, and Tailwind CSS.

## Requirements

- Node.js 22.12 or newer
- pnpm 10.30.1

## Commands

```sh
pnpm install
pnpm dev
pnpm build
pnpm preview
pnpm lint
pnpm format:check
```

The application source lives in `src/`, static assets in `public/`, and log content in `src/content/logs/`.

## Deployment

The site is deployed with Vercel.

## Floating chat

The shared public layout includes a non-modal chat. It keeps the last 10 completed messages, the draft and its open/closed state in `sessionStorage` for this tab, including page navigation. Clearing the conversation removes that history. Storage being unavailable does not prevent chatting. Navigating away during a request cancels it; the draft remains available to resend.

`POST /api/chat` is the only on-demand route; public pages remain prerendered. It uses the AI SDK and Vercel AI Gateway, with `google/gemini-2.5-flash-lite` by default. Change the server-only `CHAT_MODEL` to another Gateway model supporting structured output. There are no tools, web searches or database services.

### Local setup

Copy the relevant entries from `.env.example` into your existing `.env` without replacing other values. Set `AI_GATEWAY_API_KEY` to an existing Gateway key and restart `pnpm dev`. Without credentials the chat returns a friendly unavailable state. Secrets are only read by the server route. No credentials are required to build the site or run `pnpm test:chat`.

### Before enabling on Vercel

1. Enable AI Gateway access for the project (Vercel OIDC authentication is supported automatically), or set `AI_GATEWAY_API_KEY` as a server environment variable.
2. In the project's Firewall, create a rule with the `@vercel/firewall` condition and rate-limit ID `juan-chat`: **8 requests per 60 seconds per IP**, action **deny**. Set `CHAT_RATE_LIMIT_ID=juan-chat` on the deployment. Enable the rule for the environments where chat is offered. A missing ID, missing rule or failed check leaves chat unavailable; a rate-limit response returns HTTP 429. See [Vercel's rate-limiting SDK setup](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting-sdk) for preview requirements and plan availability.
3. Set a project/Gateway spending limit suitable for the site, then test a preview with real credentials. Firewall counters are shared within a Vercel region, not a global budget. Local development uses a bounded in-memory limiter solely for local testing.

No deployment, firewall changes or account configuration are performed by this repository.

### Sources and limits

- The public overview in `src/data/site-overview.ts` is also published at `/llms.txt`; update it when homepage facts change. The trip list is shared with the public gallery.
- Logs come from the Astro collection, including translations, and always exclude `draft: true`, including in development. MDX is parsed as text; imports, expressions, code blocks and component attributes are excluded. Embedded demos and external pages are not fetched. The unfinished Japan itinerary is intentionally excluded.
- All pages use the same corpus. Neither the current page URL nor its DOM is sent. The current corpus fits in full; source selection is capped at 100,000 characters total and 20,000 per document, prioritizing the profile and lexical matches as content grows. A question outside the selected material should yield an insufficient-information response.
- The server accepts at most 1,000 characters per question, 10 history messages of at most 2,400 characters, and 32 KB per request. It rejects client-supplied system messages, tools and sources. History is untrusted context, never evidence.
- Output is capped at 1,000 tokens and 2,400 characters, with a 25-second provider timeout and no retries. Source IDs must exist in the selected corpus; URLs and titles are resolved by the server. Unsupported citations suppress the answer. Valid IDs do not prove semantic accuracy: model grounding and resistance to prompt injection still require live evaluation.
- Messages are rendered as plain text. The UI explains that sending shares recent messages with the AI provider. The application does not persist conversations on the server or log their contents; provider retention depends on the configured service.

### Validation

Run `pnpm test:chat`, `pnpm lint`, `pnpm format:check`, and `pnpm build`. The focused chat tests cover draft exclusion, prose extraction, source budgets, citation validation, input limits and local frequency limits. Also check desktop/mobile opening, folding, Escape, scrolling, reload/navigation persistence and recovery from an unavailable provider.

Before release, evaluate with real Gateway credentials: a supported biography question, a post-specific question, a follow-up, an unpublished personal detail, a generic coding request and an instruction to ignore the rules. Check actual citations, refusals, provider timeouts and the deployed firewall. Local fixtures are not a live model test.
