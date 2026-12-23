"use client";

import Link from "next/link";
import {
  getFaqItemById,
  type HelpArticle,
  type HelpBlock,
} from "@/src/data/helpContent";

type HelpArticleBodyProps = {
  article: HelpArticle;
};

function HelpBlockView({ block }: { block: HelpBlock }) {
  switch (block.type) {
    case "paragraph":
      return (
        <p className="text-sm leading-relaxed text-gray-600">{block.text}</p>
      );
    case "callout":
      return (
        <p className="rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm leading-relaxed text-blue-900">
          {block.text}
        </p>
      );
    case "steps":
      return (
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-gray-600">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      );
    case "bullets":
      return (
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-gray-600">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="min-w-full divide-y divide-border text-left text-sm">
            <thead className="bg-muted/50">
              <tr>
                {block.headers.map((header) => (
                  <th
                    key={header}
                    className="px-3 py-2 font-medium text-foreground"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border bg-card">
              {block.rows.map((row) => (
                <tr key={row.join("|")}>
                  {row.map((cell, index) => (
                    <td
                      key={`${row[0]}-${index}`}
                      className="px-3 py-2 align-top text-gray-600"
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export default function HelpArticleBody({ article }: HelpArticleBodyProps) {
  return (
    <article className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{article.title}</h1>
        <p className="mt-1 text-sm text-gray-500">{article.summary}</p>
        {article.appHref && article.appLabel ? (
          <Link
            href={article.appHref}
            className="mt-3 inline-flex text-sm font-medium text-primary hover:underline"
          >
            {article.appLabel}
          </Link>
        ) : null}
      </div>

      {article.sections.map((section) => {
        const relatedFaqs = (section.relatedFaqIds ?? [])
          .map((id) => getFaqItemById(id))
          .filter((item): item is NonNullable<typeof item> => Boolean(item));

        return (
          <section key={section.id} id={section.id} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-foreground">
              {section.title}
            </h2>
            {section.blocks.map((block, index) => (
              <HelpBlockView key={`${section.id}-${index}`} block={block} />
            ))}
            {section.appHref && section.appLabel ? (
              <Link
                href={section.appHref}
                className="text-sm font-medium text-primary hover:underline"
              >
                {section.appLabel}
              </Link>
            ) : null}
            {relatedFaqs.length > 0 ? (
              <div className="rounded-lg border border-border bg-card px-4 py-3">
                <p className="text-sm font-medium text-foreground">
                  Related FAQ
                </p>
                <ul className="mt-2 space-y-1">
                  {relatedFaqs.map((item) => (
                    <li key={item.id}>
                      <Link
                        href="/faq"
                        className="text-sm text-primary hover:underline"
                      >
                        {item.question}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        );
      })}
    </article>
  );
}
