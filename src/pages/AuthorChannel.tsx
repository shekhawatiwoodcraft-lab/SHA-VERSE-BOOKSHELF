import { useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { dynamicRpc } from "@/integrations/supabase/dynamic";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtimeScope } from "@/hooks/useRealtimeScope";
import { formatDistanceToNow } from "date-fns";
import {
  ArrowLeft, Book, Users, Eye, Grid, List, Settings, Share2, Bell, BellOff, Edit, BarChart3
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BookCard from "@/components/bookshelf/BookCard";
import { ShareDialog } from "@/components/ShareDialog";
import { BOOK_PUBLIC_COLUMNS } from "@/lib/constants/bookshelf";
import { excludeSeedBooks } from "@/modules/bookshelf/lib/seedFilter";
import { recordBookView } from "@/lib/analytics/tracking";
import { ChannelAnalyticsPanel } from "@/components/bookshelf/analytics/ChannelAnalyticsPanel";
import { toast } from "sonner";
import { useRegisterBackOverlay, useSmartBack } from "@/lib/navigation";
import { isSchemaMissingError } from "@/integrations/supabase/config";
import { VerificationBadge } from "@/components/verification/VerificationBadge";
import { ProfileStatusAvatar } from "@/components/verification/ProfileStatusAvatar";
import { ManageProfileStatusDialog } from "@/components/verification/ManageProfileStatusDialog";
import {
  resolveChannelVerificationBadge,
  useVerifiedChannelsDirectory,
} from "@/hooks/useVerificationSystem";

const AuthorChannel = () => {
  const { channelId } = useParams();
  const navigate = useNavigate();
  const handleBack = useSmartBack("/bookshelf");
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [showShareDialog, setShowShareDialog] = useState(false);
  const [showManageStatusDialog, setShowManageStatusDialog] = useState(false);
  useRegisterBackOverlay(showShareDialog, "author-channel-share", () => setShowShareDialog(false));

  const { data: channel, isLoading: channelLoading } = useQuery({
    queryKey: ["author-channel", channelId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("channels")
        .select("*")
        .eq("id", channelId)
        .single();
      if (error) {
        if (isSchemaMissingError(error)) return null;
        throw error;
      }
      return data;
    },
    enabled: !!channelId,
    staleTime: 0,
    refetchOnMount: "always",
  });

  // Fetch books with real-time updates
  const { data: books = [], isLoading: booksLoading } = useQuery({
    queryKey: ["author-books", channelId],
    queryFn: async () => {
      const { data, error } = await excludeSeedBooks(
        supabase
          .from("books")
          .select(`
            ${BOOK_PUBLIC_COLUMNS},
            channel:channels!books_channel_id_fkey(id, name, avatar_url, user_id)
          `)
          .eq("channel_id", channelId)
          .order("created_at", { ascending: false })
      );
      if (error) {
        if (isSchemaMissingError(error)) return [];
        throw error;
      }
      return data;
    },
    enabled: !!channelId,
  });

  // Fetch real-time channel metrics with proper cleanup
  const { data: channelMetrics } = useQuery({
    queryKey: ["channel-metrics", channelId],
    queryFn: async () => {
      if (!channelId) return null;
      
      // Get total views and downloads from all books in this channel
      const { data: bookStats, error: statsError } = await excludeSeedBooks(
        supabase
          .from("books")
          .select("views_count, downloads_count")
          .eq("channel_id", channelId)
      );
      
      if (statsError) {
        if (isSchemaMissingError(statsError)) return { totalViews: 0, totalDownloads: 0, booksCount: 0 };
        throw statsError;
      }
      
      const totalViews = bookStats?.reduce((sum, book) => sum + (book.views_count || 0), 0) || 0;
      const totalDownloads = bookStats?.reduce((sum, book) => sum + (book.downloads_count || 0), 0) || 0;
      
      return {
        totalViews,
        totalDownloads,
        booksCount: bookStats?.length || 0
      };
    },
    enabled: !!channelId,
    staleTime: 0,
    refetchOnMount: "always",
  });

  const { data: isSubscribed } = useQuery({
    queryKey: ["author-subscribed", channelId, user?.id],
    queryFn: async () => {
      if (!user?.id || !channelId) return false;
      const { data } = await supabase
        .from("subscriptions")
        .select("id")
        .eq("channel_id", channelId)
        .eq("user_id", user.id)
        .maybeSingle();
      return !!data;
    },
    enabled: !!channelId && !!user?.id,
  });

  const toggleSubscribe = useMutation({
    mutationFn: async () => {
      if (!user?.id || !channelId) throw new Error("Not authenticated");
      if (isSubscribed) {
        const { error } = await dynamicRpc("unsubscribe_from_channel", { target_channel_id: channelId });
        if (error) throw error;
      } else {
        const { error } = await dynamicRpc("subscribe_to_channel", { target_channel_id: channelId });
        if (error) throw error;
      }
    },
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["author-channel", channelId] });
      await queryClient.cancelQueries({ queryKey: ["author-subscribed", channelId, user?.id] });
      const prevChannel = queryClient.getQueryData<typeof channel>(["author-channel", channelId]);
      const prevSubscribed = queryClient.getQueryData<boolean>(["author-subscribed", channelId, user?.id]);
      queryClient.setQueryData(["author-subscribed", channelId, user?.id], !isSubscribed);
      queryClient.setQueryData<typeof channel>(["author-channel", channelId], (old) => old ? {
        ...old,
        subscribers_count: isSubscribed
          ? Math.max(0, (old.subscribers_count || 0) - 1)
          : (old.subscribers_count || 0) + 1,
      } : old);
      return { prevChannel, prevSubscribed };
    },
    onError: (
      _err: unknown,
      _vars: void,
      context: { prevChannel?: typeof channel; prevSubscribed?: boolean } | undefined,
    ) => {
      queryClient.setQueryData(["author-channel", channelId], context?.prevChannel);
      queryClient.setQueryData(["author-subscribed", channelId, user?.id], context?.prevSubscribed);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["author-subscribed", channelId, user?.id] });
      queryClient.invalidateQueries({ queryKey: ["author-channel", channelId] });
      queryClient.invalidateQueries({ queryKey: ["channel-metrics", channelId] });
      queryClient.invalidateQueries({ queryKey: ["channelMetrics", channelId] });
      queryClient.invalidateQueries({ queryKey: ["channel-analytics-raw", channelId] });
      queryClient.invalidateQueries({ queryKey: ["channels", "books"] });
      queryClient.invalidateQueries({ queryKey: ["books", "subscribed"] });
      queryClient.invalidateQueries({
        predicate: (q) => {
          const key = q.queryKey[0];
          if (key !== "book" && !(key === "books" && q.queryKey[1] === "detail")) return false;
          const data = q.state.data as { channel_id?: string; channel?: { id?: string } } | null | undefined;
          return data?.channel_id === channelId || data?.channel?.id === channelId;
        },
      });
      toast.success(isSubscribed ? "Unsubscribed" : "Subscribed!");
    },
  });

  useRealtimeScope([channelId ? `channel:${channelId}` : null, "global:books"]);

  // handleShare removed - using ShareDialog instead

  const { directory } = useVerifiedChannelsDirectory();
  const channelBadge = resolveChannelVerificationBadge(directory, {
    channelId: channel?.id,
    userId: channel?.user_id,
    verificationTier: (channel as { verification_tier?: string } | null)?.verification_tier,
    verificationExpiresAt: (channel as { verification_expires_at?: string | null } | null)?.verification_expires_at,
    verificationIsAdmin: (channel as { verification_is_admin?: boolean } | null)?.verification_is_admin,
  });

  const isOwner = channel?.user_id === user?.id;
  // Use real-time metrics instead of calculated values
  const totalViews = channelMetrics?.totalViews || 0;
  const totalDownloads = channelMetrics?.totalDownloads || 0;
  const booksCount = channelMetrics?.booksCount || books.length;

  const formatCount = (count: number) => {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
    return count.toString();
  };

  if (channelLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background">
        <Users className="w-16 h-16 text-muted-foreground mb-4" />
        <h1 className="text-xl font-semibold">Author not found</h1>
        <Button variant="link" onClick={() => navigate("/bookshelf")}>
          Back to Bookshelf
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background pb-20">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-card/80 backdrop-blur-lg border-b">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-4">
          <Button variant="ghost" size="icon" aria-label="Back" onClick={() => handleBack()}>
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <h1 className="font-semibold truncate">{channel.name}</h1>
            <VerificationBadge
              tier={channelBadge.tier}
              isPermanentAdmin={channelBadge.isPermanentAdmin}
              size="sm"
            />
          </div>
          {isOwner && (
            <Button variant="ghost" size="icon" onClick={() => navigate(`/bookshelf/channel/${channelId}/edit`)}>
              <Settings className="w-5 h-5" />
            </Button>
          )}
        </div>
      </header>

      {/* Banner */}
      <div className="h-32 sm:h-48 bg-gradient-primary relative overflow-hidden">
        {channel.banner_url && (
          <img
            key={channel.banner_url}
            src={channel.banner_url}
            alt="Banner"
            className="w-full h-full object-cover"
          />
        )}
      </div>

      {/* Channel Info */}
      <div className="max-w-6xl mx-auto px-4">
        <div className="flex flex-col sm:flex-row items-center sm:items-end gap-4 -mt-12 sm:-mt-8 mb-6">
          <ProfileStatusAvatar userId={channel.user_id} channelId={channel.id} allowManage={Boolean(isOwner)}>
            <Avatar className="w-24 h-24 sm:w-32 sm:h-32 border-4 border-background shadow-lg">
              <AvatarImage key={channel.avatar_url || "empty"} src={channel.avatar_url || ""} />
              <AvatarFallback className="text-3xl">{channel.name.charAt(0)}</AvatarFallback>
            </Avatar>
          </ProfileStatusAvatar>

          <div className="flex-1 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mb-1">
              <h1 className="text-2xl font-bold">{channel.name}</h1>
              <VerificationBadge
                tier={channelBadge.tier}
                isPermanentAdmin={channelBadge.isPermanentAdmin}
                size="lg"
              />
              <Badge variant="secondary">Author</Badge>
            </div>
            <p className="text-muted-foreground mb-2">
              {formatCount(channel.subscribers_count || 0)} subscribers • {formatCount(booksCount)} books
            </p>
            {channel.description && (
              <p className="text-sm text-muted-foreground line-clamp-2">{channel.description}</p>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {!isOwner && (
              <Button
                variant={isSubscribed ? "outline" : "default"}
                onClick={() => toggleSubscribe.mutate(undefined)}
                disabled={!user}
              >
                {isSubscribed ? (
                  <>
                    <BellOff className="w-4 h-4 mr-2" />
                    Unsubscribe
                  </>
                ) : (
                  <>
                    <Bell className="w-4 h-4 mr-2" />
                    Subscribe
                  </>
                )}
              </Button>
            )}
            <Button variant="outline" onClick={() => setShowShareDialog(true)}>
              <Share2 className="w-4 h-4 mr-2" />
              Share
            </Button>
            {isOwner && (
              <>
                {(channelBadge.tier === "blue" || channelBadge.tier === "gold" || channelBadge.isPermanentAdmin) && (
                  <Button variant="secondary" onClick={() => setShowManageStatusDialog(true)}>
                    Manage Status
                  </Button>
                )}
                <Button onClick={() => navigate(`/bookshelf/channel/${channelId}/analytics`)}>
                  <BarChart3 className="w-4 h-4 mr-2" />
                  Analytics
                </Button>
                <Button variant="outline" onClick={() => navigate(`/bookshelf/channel/${channelId}/edit`)}>
                  <Edit className="w-4 h-4 mr-2" />
                  Edit
                </Button>
                <ManageProfileStatusDialog
                  open={showManageStatusDialog}
                  onOpenChange={setShowManageStatusDialog}
                />
              </>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <Card className="p-4 text-center">
            <Book className="w-6 h-6 mx-auto mb-2 text-primary" />
            <div className="text-2xl font-bold">{formatCount(booksCount)}</div>
            <div className="text-xs text-muted-foreground">Books</div>
          </Card>
          <Card className="p-4 text-center">
            <Users className="w-6 h-6 mx-auto mb-2 text-primary" />
            <div className="text-2xl font-bold">{formatCount(channel.subscribers_count || 0)}</div>
            <div className="text-xs text-muted-foreground">Subscribers</div>
          </Card>
          <Card className="p-4 text-center">
            <Eye className="w-6 h-6 mx-auto mb-2 text-primary" />
            <div className="text-2xl font-bold">{formatCount(totalViews)}</div>
            <div className="text-xs text-muted-foreground">Total Views</div>
          </Card>
          <Card className="p-4 text-center">
            <Book className="w-6 h-6 mx-auto mb-2 text-primary" />
            <div className="text-2xl font-bold">{formatCount(totalDownloads)}</div>
            <div className="text-xs text-muted-foreground">Downloads</div>
          </Card>
        </div>

        {/* Tabs */}
        <Tabs defaultValue="books">
          <TabsList className="mb-4">
            <TabsTrigger value="books">Books</TabsTrigger>
            {isOwner && <TabsTrigger value="analytics">Analytics</TabsTrigger>}
            <TabsTrigger value="about">About</TabsTrigger>
          </TabsList>

          <TabsContent value="books">
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-semibold">All Books ({formatCount(booksCount)})</h2>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setViewMode("grid")}
                  className={viewMode === "grid" ? "bg-accent" : ""}
                >
                  <Grid className="w-4 h-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setViewMode("list")}
                  className={viewMode === "list" ? "bg-accent" : ""}
                >
                  <List className="w-4 h-4" />
                </Button>
              </div>
            </div>

            {booksLoading ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Card key={i} className="animate-pulse">
                    <div className="aspect-[2/3] bg-muted" />
                    <div className="p-3 space-y-2">
                      <div className="h-4 bg-muted rounded" />
                      <div className="h-3 bg-muted rounded w-2/3" />
                    </div>
                  </Card>
                ))}
              </div>
            ) : books.length === 0 ? (
              <Card className="p-8 text-center">
                <Book className="w-12 h-12 mx-auto mb-4 text-muted-foreground" />
                <h3 className="font-semibold mb-2">No books yet</h3>
                <p className="text-muted-foreground text-sm">
                  {isOwner ? "Upload your first book to get started!" : "This author hasn't published any books yet."}
                </p>
              </Card>
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {books.map((book) => (
                  <BookCard key={book.id} book={book} />
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {books.map((book) => (
                  <Card
                    key={book.id}
                    className="p-4 flex gap-4 hover:shadow-md transition-shadow cursor-pointer"
                    onClick={() => {
                      void recordBookView(book.id);
                      navigate(`/bookshelf/book/${book.id}`, { state: { countedView: true } });
                    }}
                  >
                    <div className="w-20 h-28 flex-shrink-0 rounded-lg overflow-hidden bg-gradient-primary">
                      {book.cover_url ? (
                        <img src={book.cover_url} alt={book.title} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Book className="w-8 h-8 text-white" />
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold line-clamp-1">{book.title}</h3>
                      <p className="text-sm text-muted-foreground">{book.author}</p>
                      <p className="text-xs text-muted-foreground line-clamp-2 mt-1">{book.description}</p>
                      <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Eye className="w-3 h-3" /> {formatCount(book.views_count || 0)}
                        </span>
                        <span>{formatDistanceToNow(new Date(book.created_at), { addSuffix: true })}</span>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          {isOwner && channelId && (
            <TabsContent value="analytics">
              <ChannelAnalyticsPanel channelId={channelId} compact />
            </TabsContent>
          )}

          <TabsContent value="about">
            <Card className="p-6">
              <h2 className="font-semibold mb-4">About {channel.name}</h2>
              <p className="text-muted-foreground whitespace-pre-wrap">
                {channel.description || "This author hasn't added a description yet."}
              </p>
              <div className="mt-6 pt-6 border-t">
                <h3 className="font-medium mb-2">Statistics</h3>
                <ul className="text-sm text-muted-foreground space-y-1">
                  <li>Joined {channel.created_at ? formatDistanceToNow(new Date(channel.created_at), { addSuffix: true }) : "Unknown"}</li>
                  <li>{formatCount(booksCount)} books published</li>
                  <li>{formatCount(channel.subscribers_count || 0)} subscribers</li>
                  <li>{formatCount(totalViews)} total views</li>
                </ul>
              </div>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
      
      <ShareDialog
        open={showShareDialog}
        onOpenChange={setShowShareDialog}
        postId={channelId || ''}
        postType="book"
        postContent={`Check out ${channel?.name}'s bookshelf channel!`}
        postImage={channel?.avatar_url}
      />
    </div>
  );
};

export default AuthorChannel;
