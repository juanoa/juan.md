import type { CollectionEntry } from "astro:content";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkMdx from "remark-mdx";
import { siteOverview } from "@/data/site-overview";
import { trips } from "@/data/trips";
import type { ChatSource } from "./shared";

export interface SourceDocument extends ChatSource {
  id: string;
  content: string;
}

interface TextNode {
  type: string;
  value?: string;
  children?: TextNode[];
}

// Parse prose without executing MDX or including imports, expressions or code.
export function proseFromMdx(body: string) {
  const tree = unified().use(remarkParse).use(remarkMdx).parse(body);
  function read(node: TextNode): string {
    if (node.type === "text" || node.type === "inlineCode") {
      return node.value ?? "";
    }
    if (
      node.type === "code" ||
      node.type === "mdxjsEsm" ||
      node.type.endsWith("Expression")
    )
      return "";
    return (node.children ?? [])
      .map(read)
      .join(node.type === "paragraph" ? "" : "\n");
  }
  return read(tree)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function getChatCorpus(): Promise<SourceDocument[]> {
  const { getCollection } = await import("astro:content");
  return buildCorpus(await getCollection("logs", (entry) => !entry.data.draft));
}

export function buildCorpus(logs: CollectionEntry<"logs">[]): SourceDocument[] {
  return [
    {
      id: "home",
      title: "About Juan · Work & projects",
      url: "https://juan.md/",
      content: siteOverview,
    },
    {
      id: "trips",
      title: "Trips",
      url: "https://juan.md/trips",
      content: trips.map(({ name, year }) => `${name}: ${year}`).join("\n"),
    },
    ...logs
      .filter((entry) => !entry.data.draft)
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((entry) => ({
        id: entry.id,
        title: entry.data.title,
        url: new URL(`/${entry.id}`, "https://juan.md").href,
        content: `${entry.data.title}\n${entry.data.description}\nPublished: ${entry.data.createdAt.toISOString().slice(0, 10)}\n${proseFromMdx(entry.body ?? "")}`,
      })),
  ];
}

// The current corpus fits in full. As it grows, prefer matching documents and
// keep an explicit ceiling; omitted material must never be treated as evidence.
export function selectSources(documents: SourceDocument[], question: string) {
  const words =
    question
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const score = (document: SourceDocument) => {
    const text = `${document.title} ${document.content}`
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "");
    return words.filter((word) => text.includes(word)).length;
  };
  const ranked = [...documents].sort(
    (a, b) =>
      Number(b.id === "home") - Number(a.id === "home") ||
      score(b) - score(a) ||
      a.id.localeCompare(b.id),
  );
  let remaining = 100_000;
  return ranked.flatMap((document) => {
    const content = document.content.slice(0, Math.min(20_000, remaining));
    remaining -= content.length;
    return content ? [{ ...document, content }] : [];
  });
}
