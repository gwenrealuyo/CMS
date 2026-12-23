"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import DashboardLayout from "@/src/components/layout/DashboardLayout";
import ProtectedRoute from "@/src/components/auth/ProtectedRoute";
import LoadingSpinner from "@/src/components/ui/LoadingSpinner";
import ToolbarSearch from "@/src/components/ui/ToolbarSearch";
import HelpArticleBody from "@/src/components/help/HelpArticleBody";
import HelpArticleNav from "@/src/components/help/HelpArticleNav";
import { useAuth } from "@/src/contexts/AuthContext";
import { usePageTitle } from "@/src/hooks/usePageTitle";
import {
  articleMatchesQuery,
  findHelpArticle,
  getVisibleHelpArticles,
  helpArticles,
} from "@/src/data/helpContent";

export default function HelpPage() {
  return (
    <ProtectedRoute>
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-background">
            <LoadingSpinner />
          </div>
        }
      >
        <HelpPageContent />
      </Suspense>
    </ProtectedRoute>
  );
}

function HelpPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.role === "ADMIN";
  const section = searchParams.get("section");
  const articles = useMemo(() => getVisibleHelpArticles(isAdmin), [isAdmin]);
  const article = findHelpArticle(section, isAdmin);
  const [query, setQuery] = useState("");

  usePageTitle(article ? article.title : "Help");

  useEffect(() => {
    if (!section) return;
    const requested = helpArticles.find((item) => item.slug === section);
    if (!requested) {
      router.replace("/help");
      return;
    }
    if (requested.audience === "admin" && !isAdmin) {
      router.replace("/help");
    }
  }, [section, isAdmin, router]);

  const filteredArticles = articles.filter((item) =>
    articleMatchesQuery(item, query)
  );

  return (
    <DashboardLayout>
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 lg:flex-row lg:items-start">
        <aside className="hidden w-56 shrink-0 lg:block">
          <div className="sticky top-20 rounded-lg border border-border bg-card p-3">
            <p className="mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-gray-400">
              Help
            </p>
            <HelpArticleNav articles={articles} activeSlug={article?.slug ?? null} />
          </div>
        </aside>

        <div className="min-w-0 flex-1">
          {article ? (
            <div className="flex flex-col gap-4">
              <Link
                href="/help"
                className="text-sm font-medium text-primary hover:underline lg:hidden"
              >
                All topics
              </Link>
              <HelpArticleBody article={article} />
            </div>
          ) : (
            <div className="flex flex-col gap-6">
              <div>
                <h1 className="text-2xl font-bold text-foreground">Help</h1>
                <p className="mt-1 text-sm text-gray-500">
                  Step-by-step guides for each module. For short answers, browse
                  the{" "}
                  <Link href="/faq" className="font-medium text-primary hover:underline">
                    FAQ
                  </Link>
                  .
                </p>
              </div>

              <ToolbarSearch
                value={query}
                onChange={setQuery}
                placeholder="Search guides…"
                ariaLabel="Search help guides"
                fullWidth
              />

              {filteredArticles.length === 0 ? (
                <p className="text-sm text-gray-500">
                  No guides match that search. Try a module name or a task such
                  as “submit report”.
                </p>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {filteredArticles.map((item) => (
                    <li key={item.slug}>
                      <Link
                        href={`/help?section=${item.slug}`}
                        className="block h-full rounded-lg border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-blue-50/40"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="text-base font-semibold text-foreground">
                            {item.title}
                          </h2>
                          {item.audience === "admin" ? (
                            <span className="shrink-0 text-xs text-gray-400">
                              Admin
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm text-gray-500">
                          {item.summary}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
