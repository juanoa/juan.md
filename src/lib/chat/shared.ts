export const MAX_INPUT_LENGTH = 1000;
export const MAX_HISTORY = 10;
export const MAX_ANSWER_LENGTH = 2400;

export interface ChatSource {
  title: string;
  url: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  sources?: ChatSource[];
}

export type ChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "answer"; text: string; sources: ChatSource[] }
  | { type: "error"; error: string };
