import { useEffect, useMemo, useState } from "react";
import { Loader2, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ReflowBook } from "@/lib/reader/types";

export interface SearchMatch {
  blockIndex: number;
  blockId?: string;
  page: number;
  chapterTitle?: string;
  preview: string;
}

interface Props {
  book: ReflowBook;
  query: string;
  onQueryChange: (query: string) => void;
  onSelect: (match: SearchMatch) => void;
  onClose: () => void;
  onRemoteSearch?: (query: string) => Promise<SearchMatch[]>;
}

function findChapterTitle(book: ReflowBook, blockIndex: number): string | undefined {
  let title: string | undefined;
  for (const ch of book.chapters) {
    if (ch.blockIndex <= blockIndex) title = ch.title;
    else break;
  }
  return title;
}

function buildMatches(book: ReflowBook, query: string): SearchMatch[] {
  const needle = query.trim().normalize("NFC").toLocaleLowerCase();
  if (needle.length < 2) return [];

  const matches: SearchMatch[] = [];
  for (let index = 0; index < book.blocks.length && matches.length < 200; index++) {
    const block = book.blocks[index];
    let text = "";
    if (block.type === "paragraph" || block.type === "heading") {
      text = block.text;
    } else if (block.type === "list") {
      text = block.items.join(" • ");
    } else if (block.type === "table") {
      text = block.rows.map((r) => r.join(" | ")).join(" ");
    } else {
      continue;
    }

    const normalizedText = text.normalize("NFC");
    const position = normalizedText.toLocaleLowerCase().indexOf(needle);
    if (position === -1) continue;
    const start = Math.max(0, position - 40);
    matches.push({
      blockIndex: index,
      blockId: block.id,
      page: block.page,
      chapterTitle: findChapterTitle(book, index),
      preview:
        (start > 0 ? "…" : "") +
        normalizedText.slice(start, position + needle.length + 60).trim() +
        "…",
    });
  }
  return matches;
}

const ReaderSearchPanel = ({
  book,
  query,
  onQueryChange,
  onSelect,
  onClose,
  onRemoteSearch,
}: Props) => {
  const [draft, setDraft] = useState(query);
  const [remoteMatches, setRemoteMatches] = useState<SearchMatch[] | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);

  const localMatches = useMemo(() => buildMatches(book, query), [book, query]);

  useEffect(() => {
    const clean = query.trim();
    if (!onRemoteSearch || clean.length < 2 || localMatches.length > 0) {
      setRemoteMatches(null);
      setRemoteLoading(false);
      return;
    }
    let cancelled = false;
    setRemoteLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await onRemoteSearch(clean);
        if (!cancelled) setRemoteMatches(res);
      } finally {
        if (!cancelled) setRemoteLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, onRemoteSearch, localMatches.length]);

  const matches = localMatches.length > 0 ? localMatches : remoteMatches ?? [];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b p-3">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={draft}
            placeholder="Search text or chapters…"
            className="pl-8"
            onChange={(event) => {
              setDraft(event.target.value);
              onQueryChange(event.target.value);
            }}
          />
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close search">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {query.trim().length < 2 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Type at least 2 characters to search.
          </p>
        ) : remoteLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Searching document…
          </div>
        ) : matches.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No results found.</p>
        ) : (
          <>
            <p className="px-2 py-1 text-xs text-muted-foreground">{matches.length} results</p>
            {matches.map((match, index) => (
              <button
                key={`${match.blockIndex}-${match.blockId || index}`}
                type="button"
                className="w-full rounded-md px-2 py-2 text-left hover:bg-muted"
                onClick={() => onSelect(match)}
              >
                <span className="line-clamp-2 text-sm">{match.preview}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {match.chapterTitle ? `${match.chapterTitle} · ` : ""}Page {match.page}
                </span>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
};

export default ReaderSearchPanel;
