import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { SEO } from "@/components/seo/SEO";
import { NotificationBell } from "@/components/notifications/NotificationBell";

import { useNavigate } from "react-router-dom";

import { useQuery } from "@tanstack/react-query";

import { Book, Check, ChevronsUpDown, Plus, Search, TrendingUp, Clock, Users, Grid, BookOpen, Heart, Star, ChevronDown, ChevronUp, X, User, LogOut, Mail, Phone, Flame, Eye, ThumbsUp, ArrowRight, LayoutDashboard, Settings as SettingsIcon, Shield } from "lucide-react";

import { Card } from "@/components/ui/card";

import { Button } from "@/components/ui/button";

import { Input } from "@/components/ui/input";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

import { Badge } from "@/components/ui/badge";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

import { cn } from "@/lib/utils";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useBooks, type Book as BookRecord } from "@/hooks/useBooks";

import { useChannels } from "@/hooks/useChannels";

import {
  useBookFeedCount,
  useSavedBooks,
  useSubscribedBookChannels,
  useSubscribedBooks,
  useVisibleBookChannels,
  type SubscribedBookChannel,
} from "@/hooks/useBookFeeds";
import { useFavoriteAuthorBooks, useFavoriteAuthors } from "@/hooks/useFavoriteAuthors";
import {
  DISCOVER_BOOKS_PAGE_SIZE,
  TRENDING_BOOKS_LIMIT,
  computePaginationState,
  computeReadingProgressStats,
  filterAuthors,
  filterReadingHistory,
  formatWeekRangeLabel,
  getCurrentWeekWindow,
  rankTrendingBooks,
  sortAuthorsByPopularity,
  type LibraryProgressFilter,
  type ReadingHistoryEntry,
} from "@/lib/bookshelf/trending";

import { useAuth } from "@/contexts/AuthContext";
import { useAppOwner } from "@/hooks/useAppOwner";
import { getProfileMenuVisibility } from "@/modules/bookshelf/lib/profileMenuAccess";

import { supabase } from "@/integrations/supabase/client";
import { dynamicFrom } from "@/integrations/supabase/dynamic";

const UploadBookDialog = lazy(() => import("@/components/bookshelf/UploadBookDialog"));

const CreateAuthorChannelDialog = lazy(() => import("@/components/bookshelf/CreateAuthorChannelDialog"));

import BookCard from "@/components/bookshelf/BookCard";

import { formatDistanceToNow } from "date-fns";

import { BOOK_CATEGORIES } from "@/lib/constants/bookshelf";

import { BookshelfGridAdSlot } from "@/components/ads";
import { ADS_HIDDEN } from "@/lib/ads/adConfig";
import { buildBookshelfGridEntries } from "@/lib/bookshelf/gridAdInterleave";
import AppLogoStatusRing from "@/components/promotions/AppLogoStatusRing";
import BookshelfHeaderBrand from "@/components/bookshelf/BookshelfHeaderBrand";
import { BOOK_PUBLIC_COLUMNS } from "@/lib/constants/bookshelf";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import type { NotificationRow } from "@/hooks/useLibraryWorkspace";
import { AdminVerificationAlertBell } from "@/components/verification/AdminVerificationAlertBell";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { ProfileStatusAvatar } from "@/components/verification/ProfileStatusAvatar";
import { useProfileStatusesDirectory } from "@/hooks/useProfileStatuses";
import {
  resolveChannelVerificationBadge,
  useVerifiedChannelsDirectory,
} from "@/hooks/useVerificationSystem";



const Bookshelf = () => {

  const navigate = useNavigate();

  const { user, signOut } = useAuth();
  const { isAppOwner } = useAppOwner();
  const { directory: verificationDir } = useVerifiedChannelsDirectory();

  useRealtimeScope([
    "global:books",
    "profiles:public",
    user?.id ? `user:${user.id}` : null,
  ]);

  const { data: workspaceNotifications } = useQuery({
    queryKey: ["workspace-notifications", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notifications" as never)
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) {
        if (isSchemaMissingError(error)) return { rows: [] as NotificationRow[], schemaMissing: true };
        throw error;
      }
      return { rows: (data || []) as NotificationRow[], schemaMissing: false };
    },
  });
  const unreadNotificationCount = (workspaceNotifications?.rows ?? []).filter((n) => !n.is_read).length;



  // Independent pagination states for different tabs could be better, 

  // but to keep UI simple we'll reset page on tab switch.

  const [activeTab, setActiveTab] = useState("discover");

  const [page, setPage] = useState(0);



  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  useEffect(() => {
    if (!searchQuery.trim()) {
      setDebouncedSearchQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);
  const [copyrightOpen, setCopyrightOpen] = useState(false);

  const [selectedCategory, setSelectedCategory] = useState("All");
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const categoryButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [selectedSubscribedAuthorId, setSelectedSubscribedAuthorId] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<LibraryProgressFilter>("all");
  const [authorsFilter, setAuthorsFilter] = useState<"all" | "favorites">("all");
  const recentSectionRef = useRef<HTMLElement | null>(null);

  const [showUploadDialog, setShowUploadDialog] = useState(false);

  const [showCreateChannelDialog, setShowCreateChannelDialog] = useState(false);

  const weekWindow = getCurrentWeekWindow();
  const weekRangeLabel = formatWeekRangeLabel(weekWindow.weekStartIso, weekWindow.weekEndIso);



  // Main Feed & Trending (via useBooks wrapper) — Discover shows strictly 10 books per page

  const { books, trendingBooks, isLoading } = useBooks({

    page,

    limit: DISCOVER_BOOKS_PAGE_SIZE,

    search: debouncedSearchQuery,

    category: selectedCategory,

  });

  const { data: discoverTotalCount = null } = useBookFeedCount({
    search: debouncedSearchQuery,
    category: selectedCategory,
    enabled: activeTab === "discover",
  });

  // Guard against realtime INSERT briefly pushing an 11th item into page cache
  const discoverBooks = useMemo(
    () => books.slice(0, DISCOVER_BOOKS_PAGE_SIZE),
    [books],
  );

  const topTrendingBooks = useMemo(
    () => rankTrendingBooks(trendingBooks).slice(0, TRENDING_BOOKS_LIMIT),
    [trendingBooks],
  );



  const { channels } = useChannels("books");

  // Hide seed-only demo author channels from public author listings
  // (non-destructive — see useVisibleBookChannels / HIDE_SEED_BOOKS).
  const visibleChannels = useVisibleBookChannels(channels);

  // All authors sorted strictly by popularity (subscribers DESC, then recency & name)
  const popularAuthors = useMemo(
    () => sortAuthorsByPopularity(visibleChannels),
    [visibleChannels],
  );

  const {
    favoriteIds: favoriteAuthorIds,
    favoriteIdSet: favoriteAuthorIdSet,
    isFavorite: isFavoriteAuthor,
    toggleFavorite: toggleFavoriteAuthor,
    isSignedIn: isSignedInForFavorites,
  } = useFavoriteAuthors();

  const favoriteAuthorsCount = useMemo(
    () => popularAuthors.filter((c) => favoriteAuthorIdSet.has(c.id)).length,
    [popularAuthors, favoriteAuthorIdSet],
  );

  const filteredAuthors = useMemo(
    () =>
      filterAuthors(popularAuthors, {
        search: debouncedSearchQuery,
        favoritesOnly: authorsFilter === "favorites",
        favoriteIds: favoriteAuthorIdSet,
      }),
    [popularAuthors, debouncedSearchQuery, authorsFilter, favoriteAuthorIdSet],
  );



  // Get user's book channel
  const userChannel = channels?.find((c) => c.user_id === user?.id);
  const { getStatusFor: getProfileStatusFor } = useProfileStatusesDirectory();
  const hasOwnActiveStatus = Boolean(
    getProfileStatusFor({ userId: user?.id, channelId: userChannel?.id }),
  );
  const profileMenu = getProfileMenuVisibility(isAppOwner, Boolean(userChannel));
  const accountAvatarUrl =
    userChannel?.avatar_url ||
    (typeof user?.user_metadata?.avatar_url === "string" ? user.user_metadata.avatar_url : "") ||
    "";
  const accountInitial = (
    userChannel?.name ||
    (typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name : "") ||
    (typeof user?.user_metadata?.name === "string" ? user.user_metadata.name : "") ||
    user?.email ||
    user?.phone ||
    "U"
  )
    .trim()
    .charAt(0)
    .toUpperCase();



  // Subscribed, Library & Authors tabs
  const isSubscribedTab = activeTab === "subscribed";
  const isLibraryTab = activeTab === "library";
  const isAuthorsTab = activeTab === "authors";

  const { data: favoriteAuthorBooks = [], isLoading: isLoadingFavoriteBooks } = useFavoriteAuthorBooks({
    favoriteChannelIds: favoriteAuthorIds,
    search: debouncedSearchQuery,
    category: selectedCategory,
    limit: 12,
    enabled: isAuthorsTab && favoriteAuthorIds.length > 0,
  });

  const { data: subscribedChannels = [] } = useSubscribedBookChannels({
    enabled: isSubscribedTab,
  });
  // Also hide seed-only demo authors from the Subscribed tab.
  const visibleSubscribedChannels = useVisibleBookChannels(
    subscribedChannels as SubscribedBookChannel[],
  );

  const { data: subscribedBooks = [], isLoading: isLoadingSubscribedBooks } = useSubscribedBooks({
    search: debouncedSearchQuery,
    category: selectedCategory,
    channelId: selectedSubscribedAuthorId,
    page: isSubscribedTab ? page : 0,
    limit: 20,
    enabled: isSubscribedTab,
  });

  // Saved Books (Server-Side Filtered & Paginated)

  const { data: savedBooks = [] } = useSavedBooks({

    search: debouncedSearchQuery,

    category: selectedCategory,

    page: isLibraryTab ? page : 0,

    limit: 20,

    enabled: isLibraryTab,

  });



  // Fetch reading history (Keep existing logic, maybe move to hook later)

  const { data: readingHistory = [] } = useQuery({

    queryKey: ["reading-history", user?.id],

    queryFn: async () => {

      if (!user?.id) return [];



      const { data } = await dynamicFrom<ReadingHistoryEntry>("book_reading_progress")

        .select(`

          id, current_page, total_pages, completed, last_read_at,

          book:books(${BOOK_PUBLIC_COLUMNS}, channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id))

        `)

        .eq("user_id", user.id)

        .order("last_read_at", { ascending: false })

        .limit(20);



      return data || [];

    },

    enabled: !!user?.id && isLibraryTab,

  });



  const categories = useMemo(
    () => [
      { name: "All", icon: Grid },
      ...BOOK_CATEGORIES.map((cat) => ({ name: cat, icon: Book })),
    ],
    [],
  );

  const handleSelectCategory = (catName: string, scrollIntoStrip = false) => {
    setSelectedCategory(catName);
    setPage(0);
    if (scrollIntoStrip) {
      requestAnimationFrame(() => {
        categoryButtonRefs.current[catName]?.scrollIntoView({
          behavior: "smooth",
          inline: "center",
          block: "nearest",
        });
      });
    }
  };



  const handleTabChange = (value: string) => {

    setActiveTab(value);

    setPage(0); // Reset pagination on tab change

    if (typeof window !== "undefined" && window.scrollY > 120) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

  };



  const renderPagination = (
    itemsCount: number,
    pageSize = 20,
    totalCount?: number | null,
    onPageChange?: () => void,
  ) => {
    const pager = computePaginationState({
      page,
      itemsCount,
      pageSize,
      totalCount,
    });

    if (!pager.shouldRender) return null;

    return (
      <nav
        aria-label="Pagination"
        className="flex items-center justify-center gap-3 sm:gap-4 mt-6"
      >
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPage((p) => Math.max(0, p - 1));
            onPageChange?.();
          }}
          disabled={!pager.hasPrevious}
        >
          Previous
        </Button>

        <span className="text-sm font-medium text-muted-foreground min-w-[76px] text-center">
          {pager.label}
        </span>

        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setPage((p) => p + 1);
            onPageChange?.();
          }}
          disabled={!pager.hasNext}
        >
          Next
        </Button>
      </nav>
    );
  };

  // Interleaves a book-shaped ad slot directly as a grid child (no outer wrapper div)
  // so unloaded native ads or dismissed web cards collapse cleanly without blank gaps.
  const renderBooksWithAds = (items: BookRecord[], every = 4, keyPrefix = "ad") => {
    const entries = buildBookshelfGridEntries(items, {
      every,
      keyPrefix,
      includeAds: !ADS_HIDDEN,
    });
    return entries.map((entry) =>
      entry.kind === "book" ? (
        <BookCard key={entry.key} book={entry.book} />
      ) : (
        <BookshelfGridAdSlot key={entry.key} slotKey={entry.slotKey} className="min-w-0" />
      ),
    );
  };



  return (

    <div className="min-h-screen bg-gradient-subtle pb-20">

      <SEO
        title="Bookshelf — Read & Share Books on Sha-Verse"
        description="Discover, read, and share books on the Sha-Verse Bookshelf. Browse author channels, track reading progress, and build your library."
        path="/bookshelf"
      />


      <Tabs value={activeTab} onValueChange={handleTabChange}>

        {/* Fixed Top Chrome: Header → Copyright Warning → Categories → Tabs */}
        <div className="sticky top-0 z-40 safe-top bg-background/95 backdrop-blur-lg border-b border-border shadow-sm">

          {/* 1. Header */}

          <header className="border-b border-border/60">

            <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-6 py-2.5 sm:py-3">

          <div className="flex items-center justify-between gap-2 sm:gap-4">

            <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">

              <AppLogoStatusRing
                src="/icons/icon-512x512.png"
                alt="Sha-Verse: Bookshelf"
                size="w-9 h-9"
                showPlus
              />

              <BookshelfHeaderBrand />

            </div>



            <div className="flex-1 max-w-md hidden sm:block">

              <div className="relative">

                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />

                <Input

                  placeholder="Search books or authors..."

                  value={searchQuery}

                  onChange={(e) => {

                    setSearchQuery(e.target.value);

                    setPage(0); // Reset page on search

                  }}

                  className="pl-10"

                />

              </div>

            </div>



            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              <AdminVerificationAlertBell />
              <NotificationBell />
              {userChannel ? (
                <Button
                  onClick={() => setShowUploadDialog(true)}
                  size="icon"
                  variant="ghost"
                  aria-label="Upload Book"
                  title="Upload Book"
                  className="rounded-full w-9 h-9 text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                >
                  <Plus className="w-5 h-5" />
                </Button>
              ) : (
                <Button
                  onClick={() => setShowCreateChannelDialog(true)}
                  size="sm"
                  className="bg-gradient-primary text-white border-0 px-2.5 sm:px-3 text-xs sm:text-sm whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 mr-1 shrink-0" />
                  Become an Author
                </Button>
              )}

              {user && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="relative shrink-0 cursor-pointer group rounded-full p-0 border-0 bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      aria-label={userChannel ? "Channel and account menu" : "Account menu"}
                    >
                      <ProfileStatusAvatar userId={user?.id} channelId={userChannel?.id} interactive={false}>
                        <div className="relative">
                          {!hasOwnActiveStatus && (
                            <div className="absolute -inset-0.5 bg-gradient-to-r from-pink-600 to-purple-600 rounded-full opacity-75 group-hover:opacity-100 blur-[2px] transition duration-200 pointer-events-none" />
                          )}
                          <Avatar className="w-9 h-9 border-2 border-background relative">
                            <AvatarImage key={accountAvatarUrl || "empty"} src={accountAvatarUrl} className="object-cover" />
                            <AvatarFallback className="bg-gradient-to-br from-indigo-500 to-purple-500 text-white text-xs font-semibold">
                              {accountInitial || <User className="w-4 h-4" />}
                            </AvatarFallback>
                          </Avatar>
                        </div>
                      </ProfileStatusAvatar>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {userChannel && profileMenu.showYourChannel && (
                      <DropdownMenuItem
                        onSelect={() => navigate(`/bookshelf/channel/${userChannel.id}`)}
                        className="cursor-pointer justify-between"
                      >
                        <span className="flex items-center">
                          <User className="w-4 h-4 mr-2" />
                          Your Channel
                        </span>
                        <VerificationBadge
                          {...resolveChannelVerificationBadge(verificationDir, {
                            channelId: userChannel.id,
                            userId: userChannel.user_id,
                            verificationIsAdmin: isAppOwner,
                          })}
                          size="xs"
                        />
                      </DropdownMenuItem>
                    )}
                    {profileMenu.showCreateChannel && (
                      <DropdownMenuItem
                        onSelect={() => setShowCreateChannelDialog(true)}
                        className="cursor-pointer"
                      >
                        <Plus className="w-4 h-4 mr-2" />
                        Create Author Channel
                      </DropdownMenuItem>
                    )}
                    {profileMenu.showLibraryWorkspace && (
                      <DropdownMenuItem
                        onSelect={() => navigate("/dashboard")}
                        className="cursor-pointer justify-between"
                      >
                        <span className="flex items-center">
                          <LayoutDashboard className="w-4 h-4 mr-2" />
                          Library Workspace
                        </span>
                        {unreadNotificationCount > 0 && (
                          <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-[10px]">
                            {unreadNotificationCount}
                          </Badge>
                        )}
                      </DropdownMenuItem>
                    )}
                    {profileMenu.showAccountSettings && (
                      <DropdownMenuItem
                        onSelect={() => navigate("/settings")}
                        className="cursor-pointer"
                      >
                        <SettingsIcon className="w-4 h-4 mr-2" />
                        Settings &amp; Themes
                      </DropdownMenuItem>
                    )}
                    {profileMenu.showAdminPanel && (
                      <DropdownMenuItem
                        onSelect={() => navigate("/admin")}
                        className="cursor-pointer"
                      >
                        <Shield className="w-4 h-4 mr-2 text-primary" />
                        Admin Panel
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => void signOut()}
                      className="cursor-pointer text-destructive focus:text-destructive"
                    >
                      <LogOut className="w-4 h-4 mr-2" />
                      Logout
                    </DropdownMenuItem>
                    {(user?.email || user?.phone) && (
                      <>
                        <DropdownMenuSeparator />
                        <div
                          className="px-2.5 py-2 flex items-center gap-2 text-xs text-muted-foreground select-all"
                          title={user.email || user.phone || ""}
                        >
                          {user.email ? (
                            <Mail className="w-3.5 h-3.5 shrink-0 text-primary/80" />
                          ) : (
                            <Phone className="w-3.5 h-3.5 shrink-0 text-primary/80" />
                          )}
                          <span className="truncate font-medium text-foreground/85">
                            {user.email || user.phone}
                          </span>
                        </div>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

          </div>



          {/* Mobile Search */}

          <div className="mt-3 sm:hidden">

            <div className="relative">

              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />

              <Input

                placeholder="Search books..."

                value={searchQuery}

                onChange={(e) => {

                  setSearchQuery(e.target.value);

                  setPage(0);

                }}

                className="pl-10"

              />

            </div>

          </div>

          </div>

        </header>

        {/* 2. Copyright Warning → 3. Categories → 4. Tabs */}
        <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-6 pt-2.5 sm:pt-3 pb-2 space-y-2.5">

          {/* Copyright Warning - Collapsible */}
          <div
            role="alert"
            className="rounded-lg border-2 border-destructive/40 bg-destructive/10 dark:bg-destructive/15 shadow-sm overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setCopyrightOpen((v) => !v)}
              aria-expanded={copyrightOpen}
              aria-controls="copyright-warning-body"
              className="w-full flex items-center gap-2 sm:gap-3 p-2.5 sm:p-3 text-left hover:bg-destructive/5 transition-colors"
            >
            <span aria-hidden className="text-lg sm:text-xl leading-none">⚠️</span>
            <h3 className="flex-1 font-bold text-destructive text-sm sm:text-base">
              Copyright Warning
            </h3>
            <span
              className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-destructive/20 text-destructive shrink-0"
              aria-hidden
            >
              {copyrightOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>
          {copyrightOpen && (
            <div id="copyright-warning-body" className="px-3 sm:px-4 pb-3 sm:pb-4 pt-0">
              <p className="text-xs sm:text-sm text-foreground/90 leading-relaxed">
                Uploading or sharing copyrighted books without proper authorization is strictly prohibited on{" "}
                <strong>SHA-VERSE: THE BOOKSHELF</strong>. Any violation may result in immediate permanent suspension of the account
                and legal action in accordance with the copyright laws and regulations applicable in the user's
                respective country.
              </p>
            </div>
          )}
        </div>

        {/* Category Tabs */}

        <div
          className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-hide"
          data-no-swipe-nav="true"
        >
          <Button
            ref={(el) => {
              categoryButtonRefs.current["All"] = el;
            }}
            variant={selectedCategory === "All" ? "default" : "outline"}
            size="sm"
            className="flex-shrink-0"
            onClick={() => handleSelectCategory("All")}
          >
            <Grid className="w-4 h-4 mr-1" />
            All
          </Button>

          <Popover open={categoryPickerOpen} onOpenChange={setCategoryPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                role="combobox"
                aria-expanded={categoryPickerOpen}
                aria-label={`Search ${BOOK_CATEGORIES.length} categories`}
                className="flex-shrink-0 gap-1"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Browse ({BOOK_CATEGORIES.length})</span>
                <ChevronsUpDown className="w-3.5 h-3.5 opacity-60" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-0 z-50" align="start">
              <Command>
                <CommandInput placeholder={`Search ${BOOK_CATEGORIES.length} categories...`} />
                <CommandList className="max-h-[280px] overflow-y-auto overscroll-contain">
                  <CommandEmpty>No category found.</CommandEmpty>
                  <CommandGroup>
                    {categories.map((cat) => (
                      <CommandItem
                        key={cat.name}
                        value={cat.name}
                        onSelect={() => {
                          handleSelectCategory(cat.name, true);
                          setCategoryPickerOpen(false);
                        }}
                      >
                        <Check
                          className={cn(
                            "mr-2 h-4 w-4",
                            selectedCategory === cat.name ? "opacity-100" : "opacity-0",
                          )}
                        />
                        {cat.name}
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>

          {categories
            .filter((cat) => cat.name !== "All")
            .map((cat) => (
              <Button
                key={cat.name}
                ref={(el) => {
                  categoryButtonRefs.current[cat.name] = el;
                }}
                variant={selectedCategory === cat.name ? "default" : "outline"}
                size="sm"
                className="flex-shrink-0"
                onClick={() => handleSelectCategory(cat.name)}
              >
                <cat.icon className="w-4 h-4 mr-1" />
                {cat.name}
              </Button>
            ))}

        </div>



        <TabsList
          data-no-swipe-nav="true"
          className="flex sm:grid sm:grid-cols-5 w-full max-w-xl overflow-x-auto scrollbar-hide relative z-10"
        >

          <TabsTrigger value="discover" data-no-swipe-nav="true" className="flex-1 whitespace-nowrap px-2.5 sm:px-3">Discover</TabsTrigger>

          <TabsTrigger value="trending" data-no-swipe-nav="true" className="flex-1 whitespace-nowrap px-2.5 sm:px-3">Trending</TabsTrigger>

          <TabsTrigger value="subscribed" data-no-swipe-nav="true" className="flex-1 whitespace-nowrap px-2.5 sm:px-3">Subscribed</TabsTrigger>

          <TabsTrigger value="library" data-no-swipe-nav="true" className="flex-1 whitespace-nowrap px-2.5 sm:px-3">Library</TabsTrigger>

          <TabsTrigger value="authors" data-no-swipe-nav="true" className="flex-1 whitespace-nowrap px-2.5 sm:px-3">Authors</TabsTrigger>

        </TabsList>

        </div>

        </div>

        {/* Scrollable Tab Content Below Tabs */}
        <div className="max-w-7xl mx-auto px-3 sm:px-4 lg:px-6 py-4 sm:py-6">

          <TabsContent value="discover" className="mt-0 space-y-6">

            {/* 1️⃣ Recently Added (10 books per page) */}
            <section ref={recentSectionRef} className="scroll-mt-72">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-lg font-semibold flex items-center gap-2">
                    <Clock className="w-5 h-5 text-primary" />
                    Recently Added
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">Newest launches first</p>
                </div>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3">
                {renderBooksWithAds(discoverBooks, 4, "recent-ad")}
              </div>

              {isLoading && (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3 mt-4">
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <Card key={i} className="overflow-hidden animate-pulse">
                      <div className="aspect-[2/3] bg-muted" />
                      <div className="p-3 space-y-2">
                        <div className="h-4 bg-muted rounded" />
                        <div className="h-3 bg-muted rounded w-2/3" />
                      </div>
                    </Card>
                  ))}
                </div>
              )}

              {!isLoading && discoverBooks.length === 0 && (
                <Card className="p-8 text-center">
                  <Book className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                  <h3 className="font-semibold mb-2">No books found</h3>
                  <p className="text-muted-foreground text-sm">
                    {searchQuery ? "Try a different search term" : "Be the first to upload a book!"}
                  </p>
                </Card>
              )}

              {renderPagination(
                books.length,
                DISCOVER_BOOKS_PAGE_SIZE,
                discoverTotalCount,
                () => {
                  recentSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                },
              )}
            </section>

            {/* 2️⃣ Trending Books (Top 10 weekly) */}
            <section>
              <div className="mb-4">
                <h2 className="text-lg font-semibold flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-primary" />
                  Trending Books
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Weekly ranking · Top {TRENDING_BOOKS_LIMIT} · Auto-updates every week by views &amp; likes
                </p>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3">
                {renderBooksWithAds(topTrendingBooks, 4, "trend-ad")}
              </div>
            </section>

            {/* 3️⃣ Popular Authors (ALL authors sorted most popular first) */}
            <section>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="text-lg font-semibold flex items-center gap-2">
                    <Users className="w-5 h-5 text-primary" />
                    Popular Authors
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Most subscribers first · Showing all {popularAuthors.length} authors
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs shrink-0"
                  onClick={() => handleTabChange("authors")}
                >
                  Manage Favorites
                </Button>
              </div>
              {popularAuthors.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                  {popularAuthors.map((channel) => (
                    <Card
                      key={channel.id}
                      className="p-4 text-center hover:shadow-md transition-shadow cursor-pointer"
                      onClick={() => navigate(`/bookshelf/channel/${channel.id}`)}
                    >
                      <div className="mx-auto mb-2 inline-flex">
                        <ProfileStatusAvatar userId={channel.user_id} channelId={channel.id}>
                          <Avatar className="w-16 h-16">
                            <AvatarImage src={channel.avatar_url || ""} />
                            <AvatarFallback>{channel.name.charAt(0)}</AvatarFallback>
                          </Avatar>
                        </ProfileStatusAvatar>
                      </div>
                      <div className="flex items-center justify-center gap-1 min-w-0">
                        <h3 className="font-semibold text-sm truncate min-w-0">{channel.name}</h3>
                        <VerificationBadge
                          {...resolveChannelVerificationBadge(verificationDir, {
                            channelId: channel.id,
                            userId: channel.user_id,
                            verificationTier: (channel as { verification_tier?: string | null }).verification_tier,
                            verificationExpiresAt: (channel as { verification_expires_at?: string | null }).verification_expires_at,
                            verificationIsAdmin: (channel as { verification_is_admin?: boolean | null }).verification_is_admin,
                          })}
                          size="xs"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {channel.subscribers_count || 0} subscribers
                      </p>
                      <Badge variant="secondary" className="mt-2 text-xs">
                        Author
                      </Badge>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card className="p-6 text-center">
                  <Users className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                  <p className="text-muted-foreground text-sm">No author channels yet</p>
                </Card>
              )}
            </section>

          </TabsContent>



          <TabsContent value="trending" className="mt-0 space-y-6">

            {/* Weekly Trending Banner matching Screenshot 693 */}
            <div className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-gradient-to-r from-amber-50/95 via-orange-50/75 to-amber-50/95 dark:from-amber-950/40 dark:via-orange-950/30 dark:to-amber-950/40 px-4 py-3.5 sm:px-5 sm:py-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-orange-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Flame className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-base sm:text-lg text-foreground">
                      Weekly Trending Books
                    </h2>
                    <span className="inline-flex items-center rounded-full bg-amber-400/90 text-amber-950 px-2.5 py-0.5 text-[11px] font-semibold">
                      Auto-Updated Weekly
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Highest Views &amp; Likes first · Auto-updates every week · Week of {weekRangeLabel}
                  </p>
                </div>
              </div>
            </div>

            {/* Ranked Trending Books (Top 10 weekly) */}
            <section>
              {topTrendingBooks.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                  {topTrendingBooks.map((book, idx) => (
                    <div key={book.id} className="min-w-0 flex flex-col">
                      <BookCard book={book} rankBadge={idx + 1} />
                      <div className="flex items-center justify-center gap-3 pt-1.5 text-xs font-medium text-muted-foreground">
                        <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                          <Eye className="w-3.5 h-3.5" />
                          <span className="text-foreground/85">{book.views_count || 0}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                          <ThumbsUp className="w-3.5 h-3.5" />
                          <span className="text-foreground/85">{book.likes_count || 0}</span>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <Card className="p-8 text-center">
                  <TrendingUp className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                  <h3 className="font-semibold mb-2">No trending books in this category</h3>
                  <p className="text-muted-foreground text-sm">Try selecting a different category</p>
                </Card>
              )}
            </section>

            {/* Trending Author Channels */}
            <section>
              <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                <Users className="w-5 h-5 text-primary" />
                Trending Author Channels
              </h2>
              {popularAuthors.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                  {popularAuthors.slice(0, 12).map((channel) => (
                    <Card
                      key={channel.id}
                      className="p-4 text-center hover:shadow-md transition-shadow cursor-pointer"
                      onClick={() => navigate(`/bookshelf/channel/${channel.id}`)}
                    >
                      <div className="mx-auto mb-2 inline-flex">
                        <ProfileStatusAvatar userId={channel.user_id} channelId={channel.id}>
                          <Avatar className="w-16 h-16">
                            <AvatarImage src={channel.avatar_url || ""} />
                            <AvatarFallback>{channel.name.charAt(0)}</AvatarFallback>
                          </Avatar>
                        </ProfileStatusAvatar>
                      </div>
                      <div className="flex items-center justify-center gap-1 min-w-0">
                        <h3 className="font-semibold text-sm truncate min-w-0">{channel.name}</h3>
                        <VerificationBadge
                          {...resolveChannelVerificationBadge(verificationDir, {
                            channelId: channel.id,
                            userId: channel.user_id,
                            verificationTier: (channel as { verification_tier?: string | null }).verification_tier,
                            verificationExpiresAt: (channel as { verification_expires_at?: string | null }).verification_expires_at,
                            verificationIsAdmin: (channel as { verification_is_admin?: boolean | null }).verification_is_admin,
                          })}
                          size="xs"
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {channel.subscribers_count || 0} subscribers
                      </p>
                      <Badge variant="secondary" className="mt-2 text-xs">
                        Author
                      </Badge>
                    </Card>
                  ))}
                </div>
              ) : (
                <Card className="p-6 text-center">
                  <Users className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                  <p className="text-muted-foreground text-sm">No author channels yet</p>
                </Card>
              )}
            </section>

          </TabsContent>



          <TabsContent value="subscribed" className="mt-0 space-y-5">

            {visibleSubscribedChannels.length > 0 ? (
              <>
                {/* Horizontal Author Filter Chips matching Screenshot 694 */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubscribedAuthorId(null);
                      setPage(0);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold shrink-0 transition-colors ${
                      selectedSubscribedAuthorId === null
                        ? "bg-blue-600 text-white shadow-sm hover:bg-blue-700"
                        : "bg-card border border-border text-foreground hover:bg-accent"
                    }`}
                  >
                    All Authors ({visibleSubscribedChannels.length})
                  </button>

                  {visibleSubscribedChannels.map((channel) => {
                    const isSelected = selectedSubscribedAuthorId === channel.id;
                    return (
                      <button
                        key={channel.id}
                        type="button"
                        onClick={() => {
                          setSelectedSubscribedAuthorId(isSelected ? null : channel.id);
                          setPage(0);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium shrink-0 border transition-colors ${
                          isSelected
                            ? "bg-blue-600 text-white border-blue-600 shadow-sm hover:bg-blue-700"
                            : "bg-card border-border text-foreground hover:bg-accent"
                        }`}
                      >
                        <ProfileStatusAvatar userId={channel.user_id} channelId={channel.id}>
                          <Avatar className="w-5 h-5">
                            <AvatarImage src={channel.avatar_url || ""} />
                            <AvatarFallback className="text-[9px]">
                              {channel.name?.charAt(0)}
                            </AvatarFallback>
                          </Avatar>
                        </ProfileStatusAvatar>
                        <span className="truncate max-w-[140px]">{channel.name}</span>
                        <VerificationBadge
                          {...resolveChannelVerificationBadge(verificationDir, {
                            channelId: channel.id,
                            userId: channel.user_id,
                            verificationTier: (channel as { verification_tier?: string | null }).verification_tier,
                            verificationExpiresAt: (channel as { verification_expires_at?: string | null }).verification_expires_at,
                            verificationIsAdmin: (channel as { verification_is_admin?: boolean | null }).verification_is_admin,
                          })}
                          size="xs"
                        />
                      </button>
                    );
                  })}
                </div>

                {/* Subscribed Authors' Books Grid */}
                {isLoadingSubscribedBooks ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                    {[1, 2, 3, 4, 5, 6].map((i) => (
                      <Card key={i} className="overflow-hidden animate-pulse">
                        <div className="aspect-[2/3] bg-muted" />
                        <div className="p-3 space-y-2">
                          <div className="h-4 bg-muted rounded" />
                          <div className="h-3 bg-muted rounded w-2/3" />
                        </div>
                      </Card>
                    ))}
                  </div>
                ) : subscribedBooks.length > 0 ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                      {subscribedBooks.map((book) => (
                        <BookCard key={book.id} book={book} />
                      ))}
                    </div>
                    {renderPagination(subscribedBooks.length)}
                  </>
                ) : (
                  <Card className="p-8 text-center">
                    <BookOpen className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                    <h3 className="font-semibold mb-1">No books found</h3>
                    <p className="text-muted-foreground text-sm mb-4">
                      {selectedSubscribedAuthorId
                        ? "This author has not published any matching books yet."
                        : "Your subscribed authors haven't uploaded matching books yet."}
                    </p>
                    {selectedSubscribedAuthorId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedSubscribedAuthorId(null)}
                      >
                        Show All Subscribed Authors
                      </Button>
                    )}
                  </Card>
                )}
              </>
            ) : (
              <Card className="p-8 text-center">
                <Users className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                <h3 className="font-semibold mb-2">No Subscriptions Yet</h3>
                <p className="text-muted-foreground text-sm mb-4">
                  Subscribe to author channels to see them here
                </p>
                <Button onClick={() => setActiveTab("discover")}>
                  Discover Authors
                </Button>
              </Card>
            )}

          </TabsContent>



          <TabsContent value="library" className="mt-0 space-y-8">
            {(() => {
              const allTracked = filterReadingHistory(readingHistory, {
                filter: "all",
                search: searchQuery,
                category: selectedCategory,
              });
              const filteredTracked = filterReadingHistory(readingHistory, {
                filter: libraryFilter,
                search: searchQuery,
                category: selectedCategory,
              });

              return (
                <section className="space-y-4">
                  {/* Header matching Screenshot 695 */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-lg font-bold flex items-center gap-2">
                        <BookOpen className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        Reading In Progress ({allTracked.length})
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Books currently in your reading progress. Resume reading right where you stopped.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-1">
                        <button
                          type="button"
                          onClick={() => setLibraryFilter("all")}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            libraryFilter === "all"
                              ? "bg-card text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          All ({allTracked.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setLibraryFilter("in_progress")}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            libraryFilter === "in_progress"
                              ? "bg-card text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          In Progress
                        </button>
                        <button
                          type="button"
                          onClick={() => setLibraryFilter("finished")}
                          className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                            libraryFilter === "finished"
                              ? "bg-card text-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          Finished
                        </button>
                      </div>
                    </div>
                  </div>

                  {filteredTracked.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4">
                      {filteredTracked.map((item) => {
                        if (!item.book) return null;
                        const stats = computeReadingProgressStats(item);
                        const timeAgo = item.last_read_at
                          ? formatDistanceToNow(new Date(item.last_read_at), { addSuffix: true }).replace(/^about\s+/i, "")
                          : "recently";

                        return (
                          <Card
                            key={item.id}
                            role="article"
                            tabIndex={0}
                            aria-label={`Resume ${item.book.title}`}
                            className="overflow-hidden cursor-pointer group hover:shadow-glow transition-all flex flex-col"
                            onClick={() => navigate(`/bookshelf/read/${item.book.id}`)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                navigate(`/bookshelf/read/${item.book.id}`);
                              }
                            }}
                          >
                            <div className="relative aspect-[2/3] bg-gradient-primary overflow-hidden">
                              {item.book.cover_url ? (
                                <img
                                  key={item.book.cover_url}
                                  src={item.book.cover_url}
                                  alt={item.book.title}
                                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center">
                                  <Book className="w-10 h-10 text-white" />
                                </div>
                              )}

                              {/* Bottom Progress Overlay matching Screenshot 695 */}
                              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/65 to-transparent pt-8 pb-2 px-2.5 text-white">
                                <div className="flex items-center justify-between text-[11px] font-medium mb-1">
                                  <span>{stats.percent}% read</span>
                                  <span>Page {stats.currentPage}/{stats.totalPages}</span>
                                </div>
                                <div className="h-1 w-full bg-white/25 rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-blue-500 rounded-full transition-all"
                                    style={{ width: `${stats.percent}%` }}
                                  />
                                </div>
                              </div>
                            </div>

                            <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between">
                              <div>
                                <h3 className="font-semibold text-xs sm:text-sm line-clamp-1">
                                  {item.book.title}
                                </h3>
                                <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                  {item.book.author}
                                </p>
                              </div>

                              <div className="flex items-center justify-between gap-2 mt-2.5 text-[11px]">
                                <span className="text-muted-foreground truncate">{timeAgo}</span>
                                <span className="inline-flex items-center gap-0.5 font-semibold text-blue-600 dark:text-blue-400 group-hover:underline shrink-0">
                                  Resume <ArrowRight className="w-3 h-3" />
                                </span>
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  ) : (
                    <Card className="p-8 text-center">
                      <BookOpen className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                      <p className="text-muted-foreground text-sm">
                        {allTracked.length === 0
                          ? "Start reading a book to track your progress here."
                          : "No books match this reading filter."}
                      </p>
                    </Card>
                  )}
                </section>
              );
            })()}

            {/* Saved Books Section */}
            <section>
              <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
                <Heart className="w-5 h-5 text-primary" />
                Saved Books ({savedBooks.length})
              </h2>
              {savedBooks.length > 0 ? (
                <>
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3">
                    {renderBooksWithAds(savedBooks, 4, "saved-ad")}
                  </div>
                  {renderPagination(savedBooks.length)}
                </>
              ) : (
                <Card className="p-6 text-center">
                  <Heart className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                  <p className="text-muted-foreground text-sm">No saved books yet</p>
                </Card>
              )}
            </section>

          </TabsContent>

          <TabsContent value="authors" className="mt-0 space-y-6">
            {/* Header + Filter Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold flex items-center gap-2">
                  <Users className="w-5 h-5 text-primary" />
                  Authors ({popularAuthors.length})
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Most subscribers first · Favorite authors to get their latest updates instantly
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-1" role="group" aria-label="Filter authors">
                <button
                  type="button"
                  onClick={() => setAuthorsFilter("all")}
                  aria-pressed={authorsFilter === "all"}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    authorsFilter === "all"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  All Authors ({popularAuthors.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAuthorsFilter("favorites")}
                  aria-pressed={authorsFilter === "favorites"}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    authorsFilter === "favorites"
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Star className={cn("w-3.5 h-3.5", favoriteAuthorsCount > 0 ? "fill-sky-500 text-sky-500" : "")} />
                  Favorites ({favoriteAuthorsCount})
                </button>
              </div>
            </div>

            {/* Latest Updates from Favorite Authors */}
            {favoriteAuthorsCount > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold flex items-center gap-2">
                    <Star className="w-4 h-4 fill-sky-500 text-sky-500" />
                    Latest Updates from Favorite Authors
                  </h3>
                </div>
                {isLoadingFavoriteBooks ? (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3">
                    {[1, 2, 3, 4].map((i) => (
                      <Card key={i} className="overflow-hidden animate-pulse">
                        <div className="aspect-[2/3] bg-muted" />
                        <div className="p-3 space-y-2">
                          <div className="h-4 bg-muted rounded" />
                          <div className="h-3 bg-muted rounded w-2/3" />
                        </div>
                      </Card>
                    ))}
                  </div>
                ) : favoriteAuthorBooks.length > 0 ? (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2 sm:gap-3">
                    {favoriteAuthorBooks.map((book) => (
                      <BookCard key={book.id} book={book} />
                    ))}
                  </div>
                ) : (
                  <Card className="p-5 text-center">
                    <p className="text-sm text-muted-foreground">
                      No matching books from your favorite authors yet. New releases will appear here automatically.
                    </p>
                  </Card>
                )}
              </section>
            )}

            {/* Complete Authors Directory with per-user Favorite toggle */}
            <section className="space-y-3">
              {filteredAuthors.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                  {filteredAuthors.map((channel) => {
                    const favorited = isFavoriteAuthor(channel.id);
                    return (
                      <Card
                        key={channel.id}
                        className="p-4 text-center hover:shadow-md transition-shadow flex flex-col items-center"
                      >
                        <button
                          type="button"
                          onClick={() => navigate(`/bookshelf/channel/${channel.id}`)}
                          className="w-full flex flex-col items-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-md"
                        >
                          <div className="mx-auto mb-2 inline-flex">
                            <ProfileStatusAvatar userId={channel.user_id} channelId={channel.id}>
                              <Avatar className="w-16 h-16">
                                <AvatarImage src={channel.avatar_url || ""} />
                                <AvatarFallback>{channel.name.charAt(0)}</AvatarFallback>
                              </Avatar>
                            </ProfileStatusAvatar>
                          </div>
                          <div className="flex items-center justify-center gap-1 min-w-0 max-w-full px-1">
                            <h3 className="font-semibold text-sm truncate min-w-0">{channel.name}</h3>
                            <VerificationBadge
                              {...resolveChannelVerificationBadge(verificationDir, {
                                channelId: channel.id,
                                userId: channel.user_id,
                                verificationTier: (channel as { verification_tier?: string | null }).verification_tier,
                                verificationExpiresAt: (channel as { verification_expires_at?: string | null }).verification_expires_at,
                                verificationIsAdmin: (channel as { verification_is_admin?: boolean | null }).verification_is_admin,
                              })}
                              size="xs"
                            />
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {channel.subscribers_count || 0} subscribers
                          </p>
                        </button>

                        <div className="mt-3 w-full">
                          <Button
                            type="button"
                            size="sm"
                            variant={favorited ? "default" : "outline"}
                            className={cn(
                              "w-full h-8 text-xs gap-1.5 transition-colors",
                              favorited
                                ? "bg-sky-500 hover:bg-sky-600 text-white border border-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 dark:text-white dark:border-sky-400 shadow-sm"
                                : "hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400",
                            )}
                            onClick={() => toggleFavoriteAuthor(channel.id, channel.name)}
                            aria-pressed={favorited}
                          >
                            <Star className={cn("w-3.5 h-3.5", favorited && "fill-white text-white")} />
                            {favorited ? "Favorited" : "Favorite"}
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              ) : (
                <Card className="p-8 text-center">
                  <Star className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                  <h3 className="font-semibold mb-2">
                    {authorsFilter === "favorites"
                      ? isSignedInForFavorites
                        ? "No favorite authors yet"
                        : "Sign in to favorite authors"
                      : "No authors found"}
                  </h3>
                  <p className="text-muted-foreground text-sm mb-4">
                    {authorsFilter === "favorites"
                      ? isSignedInForFavorites
                        ? "Tap Favorite on any author to keep their latest updates right here."
                        : "Sign in to save your personal list of favorite authors and get their updates."
                      : "Try a different search term."}
                  </p>
                  {authorsFilter === "favorites" && (
                    <Button variant="outline" size="sm" onClick={() => setAuthorsFilter("all")}>
                      Browse All Authors
                    </Button>
                  )}
                </Card>
              )}
            </section>
          </TabsContent>

        </div>

      </Tabs>



      {/* Dialogs (lazy-mounted only when opened) */}

      {showUploadDialog && (
        <Suspense fallback={null}>
          <UploadBookDialog
            open={showUploadDialog}
            onOpenChange={setShowUploadDialog}
            channelId={userChannel?.id || ""}
          />
        </Suspense>
      )}

      {showCreateChannelDialog && (
        <Suspense fallback={null}>
          <CreateAuthorChannelDialog
            open={showCreateChannelDialog}
            onOpenChange={setShowCreateChannelDialog}
          />
        </Suspense>
      )}

    </div >

  );

};



export default Bookshelf;

