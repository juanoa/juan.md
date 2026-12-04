import { siteOverview } from "@/data/site-overview";
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { getLogHref, getLogLocale } from "@/lib/logs";

export const prerender = true;

export const GET: APIRoute = async ({ site }) => {
  const absoluteUrl = (path: string) => new URL(path, site).toString();
  const logs = (await getCollection("logs", (entry) => !entry.data.draft)).sort(
    (left, right) =>
      right.data.createdAt.getTime() - left.data.createdAt.getTime() ||
      left.id.localeCompare(right.id),
  );

  const articles = logs
    .map(
      (entry) =>
        `- [${entry.data.title}](${absoluteUrl(getLogHref(entry.id))}): ${entry.data.description} (Language: ${getLogLocale(entry)}).`,
    )
    .join("\n");

  const content = `${siteOverview}

## Articles

${articles}

## Social profiles

- [GitHub](https://github.com/juanoa): Juan's GitHub profile.
- [LinkedIn](https://linkedin.com/in/juanoa): Juan's LinkedIn profile.
- [X](https://x.com/juanoa_): Juan's X profile.
`;

  return new Response(content, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
