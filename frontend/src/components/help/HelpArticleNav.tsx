"use client";

import Link from "next/link";
import { HelpArticle } from "@/src/data/helpContent";

type HelpArticleNavProps = {
  articles: HelpArticle[];
  activeSlug: string | null;
  onNavigate?: () => void;
};

export default function HelpArticleNav({
  articles,
  activeSlug,
  onNavigate,
}: HelpArticleNavProps) {
  return (
    <nav aria-label="Help topics" className="flex flex-col gap-1">
      <Link
        href="/help"
        onClick={onNavigate}
        className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
          activeSlug === null
            ? "bg-blue-50 text-blue-700"
            : "text-gray-600 hover:bg-gray-50 hover:text-primary"
        }`}
      >
        All topics
      </Link>
      {articles.map((article) => {
        const isActive = article.slug === activeSlug;
        return (
          <Link
            key={article.slug}
            href={`/help?section=${article.slug}`}
            onClick={onNavigate}
            className={`rounded-lg px-3 py-2 text-sm transition-colors ${
              isActive
                ? "bg-blue-50 font-medium text-blue-700"
                : "text-gray-600 hover:bg-gray-50 hover:text-primary"
            }`}
          >
            {article.title}
            {article.audience === "admin" ? (
              <span className="ml-2 text-xs font-normal text-gray-400">
                Admin
              </span>
            ) : null}
          </Link>
        );
      })}
      <Link
        href="/faq"
        onClick={onNavigate}
        className="mt-2 rounded-lg px-3 py-2 text-sm text-gray-600 transition-colors hover:bg-gray-50 hover:text-primary"
      >
        Frequently asked questions
      </Link>
    </nav>
  );
}
