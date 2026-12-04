import { useEffect, useRef, useState, type CSSProperties } from "react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { ArrowUp, ChevronDown, MessageCircle, RotateCcw } from "lucide-react";
import {
  MAX_ANSWER_LENGTH,
  MAX_HISTORY,
  MAX_INPUT_LENGTH,
  type ChatMessage,
} from "@/lib/chat/shared";
import { readChatStream } from "@/lib/chat/stream";
import { getChatViewport } from "@/lib/chat/viewport";

const STORAGE_KEY = "juan.md:chat:v1";
interface Conversation {
  messages: ChatMessage[];
  draft: string;
  open: boolean;
}
const emptyConversation: Conversation = {
  messages: [],
  draft: "",
  open: false,
};

function restoreConversation(): Conversation {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (!saved || !Array.isArray(saved.messages)) return emptyConversation;
    const messages: ChatMessage[] = saved.messages
      .slice(-MAX_HISTORY)
      .flatMap((message: ChatMessage) => {
        if (
          !message ||
          !["user", "assistant"].includes(message.role) ||
          typeof message.text !== "string"
        )
          return [];
        return [
          {
            role: message.role,
            text: message.text.slice(0, MAX_ANSWER_LENGTH),
            sources: Array.isArray(message.sources)
              ? message.sources
                  .filter((source) => {
                    try {
                      return (
                        typeof source.title === "string" &&
                        new URL(source.url).origin === "https://juan.md"
                      );
                    } catch {
                      return false;
                    }
                  })
                  .slice(0, 4)
              : [],
          },
        ];
      });
    return {
      messages,
      draft:
        typeof saved.draft === "string"
          ? saved.draft.slice(0, MAX_INPUT_LENGTH)
          : "",
      open: saved.open === true,
    };
  } catch {
    return emptyConversation;
  }
}

export default function FloatingChat() {
  const reduceMotion = useReducedMotion();
  const [conversation, setConversation] =
    useState<Conversation>(emptyConversation);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [error, setError] = useState("");
  const [viewport, setViewport] =
    useState<ReturnType<typeof getChatViewport>>();
  const chatRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const followLatestRef = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  const { messages, draft, open } = conversation;
  const lastMessage = messages.at(-1);
  const displayedMessages: ChatMessage[] = streamingText
    ? [...messages, { role: "assistant", text: streamingText }]
    : messages;

  useEffect(() => {
    // Hydrate only after mount: sessionStorage is unavailable during prerender.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setConversation(restoreConversation());
    setReady(true);
    const visualViewport = window.visualViewport;
    const input = inputRef.current;
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const updateViewport = () =>
      setViewport(
        getChatViewport(
          window.innerHeight,
          visualViewport,
          isIOS && document.activeElement === input,
        ),
      );
    updateViewport();
    window.addEventListener("resize", updateViewport);
    visualViewport?.addEventListener("resize", updateViewport);
    visualViewport?.addEventListener("scroll", updateViewport);
    input?.addEventListener("focus", updateViewport);
    input?.addEventListener("blur", updateViewport);
    return () => {
      controllerRef.current?.abort();
      window.removeEventListener("resize", updateViewport);
      visualViewport?.removeEventListener("resize", updateViewport);
      visualViewport?.removeEventListener("scroll", updateViewport);
      input?.removeEventListener("focus", updateViewport);
      input?.removeEventListener("blur", updateViewport);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(conversation));
    } catch {
      /* The chat still works when browser storage is unavailable. */
    }
  }, [conversation, ready]);

  useEffect(() => {
    if (open && followLatestRef.current && messagesRef.current)
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
  }, [
    messages,
    streamingText,
    pending,
    error,
    open,
    viewport?.height,
    viewport?.scale,
    viewport?.iosKeyboard,
  ]);

  function collapse() {
    inputRef.current?.blur();
    // Keep focus on the chat after its expanded controls become inert.
    chatRef.current?.focus({ preventScroll: true });
    setConversation((current) => ({ ...current, open: false }));
  }

  async function send(text: string, retry = false) {
    const message = text.trim();
    if (!message || controllerRef.current || !ready) return;
    const history = (retry ? messages.slice(0, -1) : messages)
      .slice(-MAX_HISTORY)
      .map(({ role, text }) => ({ role, text }));
    const controller = new AbortController();
    controllerRef.current = controller;
    followLatestRef.current = true;
    setPending(true);
    setStreamingText("");
    setError("");
    setConversation((current) => ({
      ...current,
      draft: retry ? current.draft : "",
      open: true,
      messages: retry
        ? current.messages
        : [...current.messages, { role: "user" as const, text: message }].slice(
            -MAX_HISTORY,
          ),
    }));
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, history }),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(30_000),
        ]),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error || "Please try again shortly.");
      }
      const answer = await readChatStream(response.body, setStreamingText);
      setConversation((current) => ({
        ...current,
        messages: [
          ...current.messages,
          {
            role: "assistant" as const,
            text: answer.text,
            sources: answer.sources,
          },
        ].slice(-MAX_HISTORY),
      }));
    } catch (failure) {
      if (!controller.signal.aborted)
        setError(
          failure instanceof Error
            ? failure.message
            : "Unable to connect. Please try again.",
        );
    } finally {
      controllerRef.current = null;
      setStreamingText("");
      setPending(false);
    }
  }

  const iconButton =
    "text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-40";

  return (
    <aside
      ref={chatRef}
      aria-label="Ask about Juan"
      tabIndex={-1}
      className="chat-dock pointer-events-none fixed inset-x-0 z-50 px-4"
      data-ios-keyboard={viewport?.iosKeyboard ? "" : undefined}
      style={
        viewport &&
        ({
          "--chat-viewport-height": `${viewport.height}px`,
          "--chat-viewport-bottom": `${viewport.bottom}px`,
          "--chat-viewport-scale": viewport.scale,
        } as CSSProperties)
      }
    >
      <section
        className={cn(
          "border-border text-foreground pointer-events-auto mx-auto flex max-h-(--chat-panel-max-height) w-full max-w-xl flex-col overflow-hidden rounded-2xl border shadow-[0_6px_40px_-12px_rgb(0_0_0/0.22)]",
          open ? "bg-background" : "bg-background/75 backdrop-blur-xl",
        )}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.stopPropagation();
            collapse();
          }
        }}
      >
        <motion.div
          id="juan-chat-conversation"
          className="flex min-h-0 flex-col overflow-hidden"
          aria-hidden={!open}
          inert={!open}
          initial={false}
          animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }}
          transition={{
            height: {
              duration: reduceMotion ? 0 : 0.2,
              ease: [0.22, 1, 0.36, 1],
            },
            opacity: { duration: 0.12 },
          }}
          onAnimationComplete={() => {
            if (open && followLatestRef.current && messagesRef.current)
              messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
          }}
        >
          <header className="border-border flex shrink-0 items-center justify-end border-b px-4 py-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className={iconButton}
                aria-label="Clear conversation"
                title="Clear conversation"
                disabled={pending || !messages.length}
                onClick={() => {
                  setConversation({ ...emptyConversation, open: true });
                  setError("");
                  inputRef.current?.focus();
                }}
              >
                <RotateCcw className="size-4" />
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label="Collapse conversation"
                title="Collapse conversation"
                onClick={collapse}
              >
                <ChevronDown className="size-4" />
              </button>
            </div>
          </header>
          <div
            ref={messagesRef}
            role="log"
            aria-label="Conversation"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={pending}
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } =
                event.currentTarget;
              followLatestRef.current =
                scrollHeight - scrollTop - clientHeight < 32;
            }}
            className="scrollbar-thumb-muted-foreground/50 min-h-0 scrollbar-thin scrollbar-track-transparent overflow-y-auto overscroll-contain px-4 py-4 text-sm"
          >
            {!messages.length && (
              <div className="space-y-4 py-2">
                <p className="text-muted-foreground leading-relaxed">
                  Curious about my work, side projects or writing? Ask here and
                  keep exploring.
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    "What is Juan working on?",
                    "Tell me about his projects",
                  ].map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      className="border-border hover:bg-muted focus-visible:outline-ring rounded-full border px-3 py-2 text-xs focus-visible:outline-2 disabled:opacity-50"
                      disabled={!ready || pending}
                      onClick={() => void send(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="space-y-5">
              {displayedMessages.map((message, index) => (
                <div
                  key={index}
                  className={
                    message.role === "user"
                      ? "bg-muted ml-auto w-fit max-w-[85%] rounded-xl px-3 py-2"
                      : "pr-2"
                  }
                >
                  <p className="sr-only">
                    {message.role === "user" ? "You" : "Site assistant"}
                  </p>
                  <p className="leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap">
                    {message.text}
                  </p>
                  {!!message.sources?.length && (
                    <ul
                      aria-label="Sources"
                      className="mt-3 flex flex-wrap gap-2"
                    >
                      {message.sources.map((source) => (
                        <li key={source.url}>
                          <a
                            href={new URL(source.url).pathname}
                            className="text-muted-foreground decoration-border hover:text-foreground text-xs underline underline-offset-4"
                          >
                            {source.title}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
            {pending && !streamingText && (
              <p role="status" className="text-muted-foreground mt-4">
                Reading Juan’s published pages…
              </p>
            )}
            {error && (
              <div className="mt-4 space-y-2">
                <p role="alert" className="text-destructive leading-relaxed">
                  {error}
                </p>
                {lastMessage?.role === "user" && (
                  <button
                    type="button"
                    className="border-border hover:bg-muted focus-visible:outline-ring rounded-full border px-3 py-2 text-xs focus-visible:outline-2"
                    onClick={() => {
                      inputRef.current?.focus();
                      void send(lastMessage.text, true);
                    }}
                  >
                    Try again
                  </button>
                )}
              </div>
            )}
          </div>
          {!messages.length && (
            <p className="text-muted-foreground border-border shrink-0 border-t px-4 py-2 text-[11px] leading-relaxed">
              Recent messages stay in this tab. Sending shares them with the AI
              provider. Answers may be wrong; check the sources.
            </p>
          )}
        </motion.div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send(draft);
          }}
          className={cn(
            "flex shrink-0 items-center gap-2 p-2 pl-4",
            open && "border-border border-t",
          )}
        >
          <MessageCircle
            aria-hidden="true"
            className="text-muted-foreground size-4 shrink-0"
          />
          <label htmlFor="juan-chat-input" className="sr-only">
            Ask about Juan
          </label>
          <input
            ref={inputRef}
            id="juan-chat-input"
            type="text"
            autoComplete="off"
            value={draft}
            maxLength={MAX_INPUT_LENGTH}
            disabled={!ready}
            placeholder="Ask about Juan…"
            aria-expanded={open}
            aria-controls={open ? "juan-chat-conversation" : undefined}
            className="placeholder:text-muted-foreground focus-visible:outline-ring min-w-0 flex-1 bg-transparent py-2 text-base outline-none focus-visible:rounded-sm focus-visible:outline-2"
            onFocus={() =>
              setConversation((current) => ({ ...current, open: true }))
            }
            onClick={() =>
              setConversation((current) => ({ ...current, open: true }))
            }
            onChange={(event) =>
              setConversation((current) => ({
                ...current,
                draft: event.target.value,
                open: true,
              }))
            }
          />
          <button
            type="submit"
            disabled={!ready || pending || !draft.trim()}
            aria-label="Send message"
            onPointerDown={(event) => {
              // Keep the keyboard open when the focused composer submits by tap.
              if (
                event.button === 0 &&
                document.activeElement === inputRef.current
              )
                event.preventDefault();
            }}
            className="bg-primary text-primary-foreground focus-visible:outline-ring flex size-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-30"
          >
            <ArrowUp className="size-4" />
          </button>
        </form>
      </section>
    </aside>
  );
}
