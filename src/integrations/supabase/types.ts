export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      ad_impressions: {
        Row: {
          ad_category: string | null
          ad_unit_id: string | null
          created_at: string | null
          id: string
          placement: string | null
          revenue: number | null
          user_id: string | null
          video_id: string | null
        }
        Insert: {
          ad_category?: string | null
          ad_unit_id?: string | null
          created_at?: string | null
          id?: string
          placement?: string | null
          revenue?: number | null
          user_id?: string | null
          video_id?: string | null
        }
        Update: {
          ad_category?: string | null
          ad_unit_id?: string | null
          created_at?: string | null
          id?: string
          placement?: string | null
          revenue?: number | null
          user_id?: string | null
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ad_impressions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_conversations: {
        Row: {
          created_at: string | null
          id: string
          is_archived: boolean | null
          model_override: string | null
          share_token: string | null
          shared_at: string | null
          title: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          is_archived?: boolean | null
          model_override?: string | null
          share_token?: string | null
          shared_at?: string | null
          title?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          is_archived?: boolean | null
          model_override?: string | null
          share_token?: string | null
          shared_at?: string | null
          title?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      ai_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string | null
          id: string
          role: string
        }
        Insert: {
          content: string
          conversation_id: string
          created_at?: string | null
          id?: string
          role: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string | null
          id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      app_promotion_views: {
        Row: {
          anonymous_device_id: string | null
          id: string
          promotion_id: string
          reconciled_from_device_id: string | null
          viewed_at: string
          viewer_id: string | null
        }
        Insert: {
          anonymous_device_id?: string | null
          id?: string
          promotion_id: string
          reconciled_from_device_id?: string | null
          viewed_at?: string
          viewer_id?: string | null
        }
        Update: {
          anonymous_device_id?: string | null
          id?: string
          promotion_id?: string
          reconciled_from_device_id?: string | null
          viewed_at?: string
          viewer_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "app_promotion_views_promotion_id_fkey"
            columns: ["promotion_id"]
            isOneToOne: false
            referencedRelation: "app_promotions"
            referencedColumns: ["id"]
          },
        ]
      }
      app_promotions: {
        Row: {
          background_color: string | null
          caption: string | null
          created_at: string
          expires_at: string
          id: string
          link_url: string | null
          media_type: string
          media_url: string
          owner_id: string
          text_content: string | null
          views_count: number
        }
        Insert: {
          background_color?: string | null
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          link_url?: string | null
          media_type?: string
          media_url?: string
          owner_id: string
          text_content?: string | null
          views_count?: number
        }
        Update: {
          background_color?: string | null
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          link_url?: string | null
          media_type?: string
          media_url?: string
          owner_id?: string
          text_content?: string | null
          views_count?: number
        }
        Relationships: []
      }
      book_comments: {
        Row: {
          book_id: string
          content: string
          created_at: string | null
          id: string
          likes_count: number | null
          parent_id: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          book_id: string
          content: string
          created_at?: string | null
          id?: string
          likes_count?: number | null
          parent_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          book_id?: string
          content?: string
          created_at?: string | null
          id?: string
          likes_count?: number | null
          parent_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_comments_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "book_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "book_comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      book_counter_events: {
        Row: {
          book_id: string
          created_at: string
          id: string
          kind: string
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string
          id?: string
          kind: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string
          id?: string
          kind?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_counter_events_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      book_deletion_requests: {
        Row: {
          admin_notes: string | null
          book_id: string
          created_at: string | null
          description: string | null
          id: string
          reason: string
          reviewed_at: string | null
          reviewed_by: string | null
          scheduled_for: string | null
          status: string
          user_id: string
        }
        Insert: {
          admin_notes?: string | null
          book_id: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          scheduled_for?: string | null
          status?: string
          user_id: string
        }
        Update: {
          admin_notes?: string | null
          book_id?: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          scheduled_for?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_deletion_requests_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      book_ratings: {
        Row: {
          book_id: string
          created_at: string | null
          id: string
          rating: number
          review: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string | null
          id?: string
          rating: number
          review?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string | null
          id?: string
          rating?: number
          review?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_ratings_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      book_reading_progress: {
        Row: {
          block_id: string | null
          book_id: string
          chapter_id: string | null
          char_offset: number | null
          client_updated_at: string | null
          completed: boolean | null
          current_page: number | null
          document_version: number | null
          id: string
          last_read_at: string | null
          reading_mode: string | null
          scroll_position: number | null
          total_pages: number | null
          user_id: string
        }
        Insert: {
          block_id?: string | null
          book_id: string
          chapter_id?: string | null
          char_offset?: number | null
          client_updated_at?: string | null
          completed?: boolean | null
          current_page?: number | null
          document_version?: number | null
          id?: string
          last_read_at?: string | null
          reading_mode?: string | null
          scroll_position?: number | null
          total_pages?: number | null
          user_id: string
        }
        Update: {
          block_id?: string | null
          book_id?: string
          chapter_id?: string | null
          char_offset?: number | null
          client_updated_at?: string | null
          completed?: boolean | null
          current_page?: number | null
          document_version?: number | null
          id?: string
          last_read_at?: string | null
          reading_mode?: string | null
          scroll_position?: number | null
          total_pages?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_reading_progress_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      book_reports: {
        Row: {
          admin_notes: string | null
          book_id: string
          contact_email: string | null
          created_at: string
          description: string | null
          id: string
          reason: string
          reporter_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          admin_notes?: string | null
          book_id: string
          contact_email?: string | null
          created_at?: string
          description?: string | null
          id?: string
          reason: string
          reporter_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          admin_notes?: string | null
          book_id?: string
          contact_email?: string | null
          created_at?: string
          description?: string | null
          id?: string
          reason?: string
          reporter_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "book_reports_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      books: {
        Row: {
          age_restriction: string | null
          author: string
          book_url: string | null
          category: string | null
          channel_id: string
          comments_count: number | null
          comments_enabled: boolean | null
          cover_url: string | null
          created_at: string | null
          description: string | null
          downloads_count: number | null
          file_hash: string | null
          id: string
          language: string | null
          likes_count: number | null
          pages: number | null
          rating_avg: number | null
          rating_count: number | null
          ratings_enabled: boolean | null
          tags: string[] | null
          title: string
          views_count: number | null
          visibility: string | null
        }
        Insert: {
          age_restriction?: string | null
          author: string
          book_url?: string | null
          category?: string | null
          channel_id: string
          comments_count?: number | null
          comments_enabled?: boolean | null
          cover_url?: string | null
          created_at?: string | null
          description?: string | null
          downloads_count?: number | null
          file_hash?: string | null
          id?: string
          language?: string | null
          likes_count?: number | null
          pages?: number | null
          rating_avg?: number | null
          rating_count?: number | null
          ratings_enabled?: boolean | null
          tags?: string[] | null
          title: string
          views_count?: number | null
          visibility?: string | null
        }
        Update: {
          age_restriction?: string | null
          author?: string
          book_url?: string | null
          category?: string | null
          channel_id?: string
          comments_count?: number | null
          comments_enabled?: boolean | null
          cover_url?: string | null
          created_at?: string | null
          description?: string | null
          downloads_count?: number | null
          file_hash?: string | null
          id?: string
          language?: string | null
          likes_count?: number | null
          pages?: number | null
          rating_avg?: number | null
          rating_count?: number | null
          ratings_enabled?: boolean | null
          tags?: string[] | null
          title?: string
          views_count?: number | null
          visibility?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "books_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      calls: {
        Row: {
          answered_at: string | null
          call_type: string
          caller_id: string
          created_at: string
          duration_seconds: number | null
          end_reason: string | null
          ended_at: string | null
          id: string
          receiver_id: string
          started_at: string
          status: string
        }
        Insert: {
          answered_at?: string | null
          call_type: string
          caller_id: string
          created_at?: string
          duration_seconds?: number | null
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          receiver_id: string
          started_at?: string
          status?: string
        }
        Update: {
          answered_at?: string | null
          call_type?: string
          caller_id?: string
          created_at?: string
          duration_seconds?: number | null
          end_reason?: string | null
          ended_at?: string | null
          id?: string
          receiver_id?: string
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "calls_caller_id_fkey"
            columns: ["caller_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_caller_id_fkey"
            columns: ["caller_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_caller_id_fkey"
            columns: ["caller_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_caller_id_fkey"
            columns: ["caller_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calls_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_approval_logs: {
        Row: {
          action: string
          channel_id: string
          created_at: string | null
          id: string
          notes: string | null
          performed_by: string | null
        }
        Insert: {
          action: string
          channel_id: string
          created_at?: string | null
          id?: string
          notes?: string | null
          performed_by?: string | null
        }
        Update: {
          action?: string
          channel_id?: string
          created_at?: string | null
          id?: string
          notes?: string | null
          performed_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "channel_approval_logs_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_membership_tiers: {
        Row: {
          badge_url: string | null
          benefits: string[] | null
          channel_id: string
          created_at: string | null
          id: string
          name: string
          price_cents: number
        }
        Insert: {
          badge_url?: string | null
          benefits?: string[] | null
          channel_id: string
          created_at?: string | null
          id?: string
          name: string
          price_cents?: number
        }
        Update: {
          badge_url?: string | null
          benefits?: string[] | null
          channel_id?: string
          created_at?: string | null
          id?: string
          name?: string
          price_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "channel_membership_tiers_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_memberships: {
        Row: {
          channel_id: string
          created_at: string | null
          expires_at: string | null
          id: string
          started_at: string | null
          status: string | null
          tier_id: string
          user_id: string
        }
        Insert: {
          channel_id: string
          created_at?: string | null
          expires_at?: string | null
          id?: string
          started_at?: string | null
          status?: string | null
          tier_id: string
          user_id: string
        }
        Update: {
          channel_id?: string
          created_at?: string | null
          expires_at?: string | null
          id?: string
          started_at?: string | null
          status?: string | null
          tier_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_memberships_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channel_memberships_tier_id_fkey"
            columns: ["tier_id"]
            isOneToOne: false
            referencedRelation: "channel_membership_tiers"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_monetization: {
        Row: {
          channel_id: string
          cpm_rate_cents: number | null
          created_at: string | null
          id: string
          is_eligible: boolean | null
          minimum_payout_cents: number | null
          payout_email: string | null
          payout_method: string | null
          revenue_balance_cents: number | null
          total_earnings_cents: number | null
          total_watch_hours: number | null
          updated_at: string | null
        }
        Insert: {
          channel_id: string
          cpm_rate_cents?: number | null
          created_at?: string | null
          id?: string
          is_eligible?: boolean | null
          minimum_payout_cents?: number | null
          payout_email?: string | null
          payout_method?: string | null
          revenue_balance_cents?: number | null
          total_earnings_cents?: number | null
          total_watch_hours?: number | null
          updated_at?: string | null
        }
        Update: {
          channel_id?: string
          cpm_rate_cents?: number | null
          created_at?: string | null
          id?: string
          is_eligible?: boolean | null
          minimum_payout_cents?: number | null
          payout_email?: string | null
          payout_method?: string | null
          revenue_balance_cents?: number | null
          total_earnings_cents?: number | null
          total_watch_hours?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "channel_monetization_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: true
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      channels: {
        Row: {
          approval_status: string | null
          approved_at: string | null
          approved_by: string | null
          avatar_url: string | null
          banner_url: string | null
          category: string | null
          channel_type: string
          created_at: string | null
          description: string | null
          id: string
          name: string
          rejection_reason: string | null
          subscribers_count: number | null
          user_id: string
          username: string | null
        }
        Insert: {
          approval_status?: string | null
          approved_at?: string | null
          approved_by?: string | null
          avatar_url?: string | null
          banner_url?: string | null
          category?: string | null
          channel_type: string
          created_at?: string | null
          description?: string | null
          id?: string
          name: string
          rejection_reason?: string | null
          subscribers_count?: number | null
          user_id: string
          username?: string | null
        }
        Update: {
          approval_status?: string | null
          approved_at?: string | null
          approved_by?: string | null
          avatar_url?: string | null
          banner_url?: string | null
          category?: string | null
          channel_type?: string
          created_at?: string | null
          description?: string | null
          id?: string
          name?: string
          rejection_reason?: string | null
          subscribers_count?: number | null
          user_id?: string
          username?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "channels_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channels_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channels_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "channels_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_clears: {
        Row: {
          cleared_at: string
          conversation_id: string
          id: string
          user_id: string
        }
        Insert: {
          cleared_at?: string
          conversation_id: string
          id?: string
          user_id: string
        }
        Update: {
          cleared_at?: string
          conversation_id?: string
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_clears_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      comment_likes: {
        Row: {
          comment_id: string
          created_at: string | null
          id: string
          user_id: string
        }
        Insert: {
          comment_id: string
          created_at?: string | null
          id?: string
          user_id: string
        }
        Update: {
          comment_id?: string
          created_at?: string | null
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comment_likes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "book_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          book_id: string | null
          content: string
          created_at: string | null
          group_post_id: string | null
          id: string
          parent_comment_id: string | null
          post_id: string | null
          user_id: string
          video_id: string | null
        }
        Insert: {
          book_id?: string | null
          content: string
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          parent_comment_id?: string | null
          post_id?: string | null
          user_id: string
          video_id?: string | null
        }
        Update: {
          book_id?: string | null
          content?: string
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          parent_comment_id?: string | null
          post_id?: string | null
          user_id?: string
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comments_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_group_post_id_fkey"
            columns: ["group_post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_parent_comment_id_fkey"
            columns: ["parent_comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      content_fingerprints: {
        Row: {
          audio_hash: string | null
          combined_hash: string
          created_at: string
          id: string
          owner_id: string
          video_hash: string | null
          video_id: string
        }
        Insert: {
          audio_hash?: string | null
          combined_hash: string
          created_at?: string
          id?: string
          owner_id: string
          video_hash?: string | null
          video_id: string
        }
        Update: {
          audio_hash?: string | null
          combined_hash?: string
          created_at?: string
          id?: string
          owner_id?: string
          video_hash?: string | null
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "content_fingerprints_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_members: {
        Row: {
          conversation_id: string | null
          id: string
          is_muted: boolean | null
          joined_at: string | null
          last_read_at: string | null
          muted_until: string | null
          role: string | null
          user_id: string | null
        }
        Insert: {
          conversation_id?: string | null
          id?: string
          is_muted?: boolean | null
          joined_at?: string | null
          last_read_at?: string | null
          muted_until?: string | null
          role?: string | null
          user_id?: string | null
        }
        Update: {
          conversation_id?: string | null
          id?: string
          is_muted?: boolean | null
          joined_at?: string | null
          last_read_at?: string | null
          muted_until?: string | null
          role?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversation_members_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          created_at: string | null
          created_by: string | null
          id: string
          is_group: boolean | null
          metadata: Json | null
          request_status: string
          requested_by: string | null
          title: string | null
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_group?: boolean | null
          metadata?: Json | null
          request_status?: string
          requested_by?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_group?: boolean | null
          metadata?: Json | null
          request_status?: string
          requested_by?: string | null
          title?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      copyright_claims: {
        Row: {
          action: string | null
          admin_notes: string | null
          claimant_id: string
          created_at: string
          id: string
          match_percentage: number | null
          original_video_id: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          video_id: string
        }
        Insert: {
          action?: string | null
          admin_notes?: string | null
          claimant_id: string
          created_at?: string
          id?: string
          match_percentage?: number | null
          original_video_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          video_id: string
        }
        Update: {
          action?: string | null
          admin_notes?: string | null
          claimant_id?: string
          created_at?: string
          id?: string
          match_percentage?: number | null
          original_video_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "copyright_claims_original_video_id_fkey"
            columns: ["original_video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "copyright_claims_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_badges: {
        Row: {
          achievements: Json | null
          badge_icon_url: string | null
          badge_level: string
          channel_id: string
          created_at: string
          id: string
          total_boosts_received: number | null
          total_followers: number | null
          total_motions: number | null
          updated_at: string
          verified_at: string | null
        }
        Insert: {
          achievements?: Json | null
          badge_icon_url?: string | null
          badge_level?: string
          channel_id: string
          created_at?: string
          id?: string
          total_boosts_received?: number | null
          total_followers?: number | null
          total_motions?: number | null
          updated_at?: string
          verified_at?: string | null
        }
        Update: {
          achievements?: Json | null
          badge_icon_url?: string | null
          badge_level?: string
          channel_id?: string
          created_at?: string
          id?: string
          total_boosts_received?: number | null
          total_followers?: number | null
          total_motions?: number | null
          updated_at?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creator_badges_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: true
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_boosts: {
        Row: {
          amount_cents: number
          animation_type: string | null
          boost_tier: string
          channel_id: string
          created_at: string
          id: string
          is_highlighted: boolean | null
          message: string | null
          sender_id: string
          video_id: string | null
        }
        Insert: {
          amount_cents: number
          animation_type?: string | null
          boost_tier?: string
          channel_id: string
          created_at?: string
          id?: string
          is_highlighted?: boolean | null
          message?: string | null
          sender_id: string
          video_id?: string | null
        }
        Update: {
          amount_cents?: number
          animation_type?: string | null
          boost_tier?: string
          channel_id?: string
          created_at?: string
          id?: string
          is_highlighted?: boolean | null
          message?: string | null
          sender_id?: string
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "creator_boosts_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_boosts_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_boosts_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_boosts_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_boosts_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "creator_boosts_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      creator_earnings: {
        Row: {
          ad_revenue_cents: number | null
          boost_revenue_cents: number | null
          channel_id: string
          created_at: string
          id: string
          membership_revenue_cents: number | null
          period_end: string
          period_start: string
          total_views: number | null
          total_watch_minutes: number | null
        }
        Insert: {
          ad_revenue_cents?: number | null
          boost_revenue_cents?: number | null
          channel_id: string
          created_at?: string
          id?: string
          membership_revenue_cents?: number | null
          period_end: string
          period_start: string
          total_views?: number | null
          total_watch_minutes?: number | null
        }
        Update: {
          ad_revenue_cents?: number | null
          boost_revenue_cents?: number | null
          channel_id?: string
          created_at?: string
          id?: string
          membership_revenue_cents?: number | null
          period_end?: string
          period_start?: string
          total_views?: number | null
          total_watch_minutes?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "creator_earnings_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      earnings: {
        Row: {
          amount_cents: number | null
          created_at: string | null
          earning_type: string | null
          id: string
          user_id: string
          video_id: string | null
        }
        Insert: {
          amount_cents?: number | null
          created_at?: string | null
          earning_type?: string | null
          id?: string
          user_id: string
          video_id?: string | null
        }
        Update: {
          amount_cents?: number | null
          created_at?: string | null
          earning_type?: string | null
          id?: string
          user_id?: string
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "earnings_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      friend_suggestions: {
        Row: {
          created_at: string | null
          id: string
          reason: Json | null
          score: number | null
          suggested_user_id: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          reason?: Json | null
          score?: number | null
          suggested_user_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          reason?: Json | null
          score?: number | null
          suggested_user_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "friend_suggestions_suggested_user_id_fkey"
            columns: ["suggested_user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_suggested_user_id_fkey"
            columns: ["suggested_user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_suggested_user_id_fkey"
            columns: ["suggested_user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_suggested_user_id_fkey"
            columns: ["suggested_user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friend_suggestions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      friendships: {
        Row: {
          created_at: string | null
          friend_id: string
          id: string
          status: string
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          friend_id: string
          id?: string
          status?: string
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          friend_id?: string
          id?: string
          status?: string
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "friendships_friend_id_fkey"
            columns: ["friend_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_friend_id_fkey"
            columns: ["friend_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_friend_id_fkey"
            columns: ["friend_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_friend_id_fkey"
            columns: ["friend_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "friendships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_blocked_users: {
        Row: {
          blocked_at: string | null
          blocked_by: string | null
          group_id: string
          id: string
          reason: string | null
          user_id: string
        }
        Insert: {
          blocked_at?: string | null
          blocked_by?: string | null
          group_id: string
          id?: string
          reason?: string | null
          user_id: string
        }
        Update: {
          blocked_at?: string | null
          blocked_by?: string | null
          group_id?: string
          id?: string
          reason?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_insights: {
        Row: {
          active_members: number | null
          comments_count: number | null
          created_at: string | null
          date: string
          group_id: string
          id: string
          left_members: number | null
          new_members: number | null
          posts_count: number | null
          reactions_count: number | null
        }
        Insert: {
          active_members?: number | null
          comments_count?: number | null
          created_at?: string | null
          date?: string
          group_id: string
          id?: string
          left_members?: number | null
          new_members?: number | null
          posts_count?: number | null
          reactions_count?: number | null
        }
        Update: {
          active_members?: number | null
          comments_count?: number | null
          created_at?: string | null
          date?: string
          group_id?: string
          id?: string
          left_members?: number | null
          new_members?: number | null
          posts_count?: number | null
          reactions_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "group_insights_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_join_requests: {
        Row: {
          group_id: string
          id: string
          requested_at: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          user_id: string
        }
        Insert: {
          group_id: string
          id?: string
          requested_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          user_id: string
        }
        Update: {
          group_id?: string
          id?: string
          requested_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_join_requests_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_join_requests_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_members: {
        Row: {
          group_id: string
          id: string
          joined_at: string | null
          role: string | null
          status: string | null
          user_id: string
        }
        Insert: {
          group_id: string
          id?: string
          joined_at?: string | null
          role?: string | null
          status?: string | null
          user_id: string
        }
        Update: {
          group_id?: string
          id?: string
          joined_at?: string | null
          role?: string | null
          status?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_messages: {
        Row: {
          content: string
          created_at: string | null
          edited: boolean | null
          file_name: string | null
          file_url: string | null
          group_id: string
          id: string
          image_url: string | null
          is_deleted: boolean | null
          media_type: string | null
          media_url: string | null
          message_type: string | null
          profiles: Json | null
          reactions: Json | null
          reply_to: string | null
          user_id: string
        }
        Insert: {
          content: string
          created_at?: string | null
          edited?: boolean | null
          file_name?: string | null
          file_url?: string | null
          group_id: string
          id?: string
          image_url?: string | null
          is_deleted?: boolean | null
          media_type?: string | null
          media_url?: string | null
          message_type?: string | null
          profiles?: Json | null
          reactions?: Json | null
          reply_to?: string | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string | null
          edited?: boolean | null
          file_name?: string | null
          file_url?: string | null
          group_id?: string
          id?: string
          image_url?: string | null
          is_deleted?: boolean | null
          media_type?: string | null
          media_url?: string | null
          message_type?: string | null
          profiles?: Json | null
          reactions?: Json | null
          reply_to?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_messages_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_posts: {
        Row: {
          approval_status: string | null
          comments_count: number | null
          content: string | null
          created_at: string | null
          file_name: string | null
          file_type: string | null
          file_url: string | null
          group_id: string
          id: string
          image_url: string | null
          is_announcement: boolean | null
          likes_count: number | null
          pinned: boolean | null
          post_type: string | null
          shares_count: number | null
          user_id: string
          video_url: string | null
        }
        Insert: {
          approval_status?: string | null
          comments_count?: number | null
          content?: string | null
          created_at?: string | null
          file_name?: string | null
          file_type?: string | null
          file_url?: string | null
          group_id: string
          id?: string
          image_url?: string | null
          is_announcement?: boolean | null
          likes_count?: number | null
          pinned?: boolean | null
          post_type?: string | null
          shares_count?: number | null
          user_id: string
          video_url?: string | null
        }
        Update: {
          approval_status?: string | null
          comments_count?: number | null
          content?: string | null
          created_at?: string | null
          file_name?: string | null
          file_type?: string | null
          file_url?: string | null
          group_id?: string
          id?: string
          image_url?: string | null
          is_announcement?: boolean | null
          likes_count?: number | null
          pinned?: boolean | null
          post_type?: string | null
          shares_count?: number | null
          user_id?: string
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_posts_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_reports: {
        Row: {
          created_at: string | null
          description: string | null
          group_id: string
          id: string
          reason: string
          reported_post_id: string | null
          reported_user_id: string | null
          reporter_id: string
          resolved_at: string | null
          resolved_by: string | null
          status: string | null
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          group_id: string
          id?: string
          reason: string
          reported_post_id?: string | null
          reported_user_id?: string | null
          reporter_id: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          group_id?: string
          id?: string
          reason?: string
          reported_post_id?: string | null
          reported_user_id?: string | null
          reporter_id?: string
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "group_reports_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_roles: {
        Row: {
          assigned_at: string | null
          assigned_by: string | null
          group_id: string
          id: string
          role: string
          user_id: string
        }
        Insert: {
          assigned_at?: string | null
          assigned_by?: string | null
          group_id: string
          id?: string
          role?: string
          user_id: string
        }
        Update: {
          assigned_at?: string | null
          assigned_by?: string | null
          group_id?: string
          id?: string
          role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      group_rules: {
        Row: {
          created_at: string | null
          created_by: string | null
          description: string | null
          group_id: string
          id: string
          position: number | null
          title: string
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          group_id: string
          id?: string
          position?: number | null
          title: string
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          description?: string | null
          group_id?: string
          id?: string
          position?: number | null
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_rules_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_rules_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      group_user_warnings: {
        Row: {
          created_at: string | null
          group_id: string
          id: string
          reason: string
          user_id: string
          warned_by: string
        }
        Insert: {
          created_at?: string | null
          group_id: string
          id?: string
          reason: string
          user_id: string
          warned_by: string
        }
        Update: {
          created_at?: string | null
          group_id?: string
          id?: string
          reason?: string
          user_id?: string
          warned_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_user_warnings_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "groups"
            referencedColumns: ["id"]
          },
        ]
      }
      groups: {
        Row: {
          avatar_url: string | null
          category: string | null
          country: string | null
          cover_url: string | null
          created_at: string | null
          creator_id: string
          description: string | null
          id: string
          is_private: boolean | null
          language: string | null
          members_count: number | null
          name: string
          posts_count: number | null
          privacy: string | null
          require_join_approval: boolean | null
          require_post_approval: boolean | null
          rules: string | null
        }
        Insert: {
          avatar_url?: string | null
          category?: string | null
          country?: string | null
          cover_url?: string | null
          created_at?: string | null
          creator_id: string
          description?: string | null
          id?: string
          is_private?: boolean | null
          language?: string | null
          members_count?: number | null
          name: string
          posts_count?: number | null
          privacy?: string | null
          require_join_approval?: boolean | null
          require_post_approval?: boolean | null
          rules?: string | null
        }
        Update: {
          avatar_url?: string | null
          category?: string | null
          country?: string | null
          cover_url?: string | null
          created_at?: string | null
          creator_id?: string
          description?: string | null
          id?: string
          is_private?: boolean | null
          language?: string | null
          members_count?: number | null
          name?: string
          posts_count?: number | null
          privacy?: string | null
          require_join_approval?: boolean | null
          require_post_approval?: boolean | null
          rules?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "groups_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      likes: {
        Row: {
          book_id: string | null
          comment_id: string | null
          created_at: string | null
          group_post_id: string | null
          id: string
          post_id: string | null
          reaction_type: string | null
          user_id: string
          video_id: string | null
        }
        Insert: {
          book_id?: string | null
          comment_id?: string | null
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          reaction_type?: string | null
          user_id: string
          video_id?: string | null
        }
        Update: {
          book_id?: string | null
          comment_id?: string | null
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          reaction_type?: string | null
          user_id?: string
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "likes_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_group_post_id_fkey"
            columns: ["group_post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "likes_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      login_attempts: {
        Row: {
          attempt_type: string
          created_at: string
          id: string
          identifier: string
          ip_address: string | null
          success: boolean
          user_agent: string | null
        }
        Insert: {
          attempt_type: string
          created_at?: string
          id?: string
          identifier: string
          ip_address?: string | null
          success?: boolean
          user_agent?: string | null
        }
        Update: {
          attempt_type?: string
          created_at?: string
          id?: string
          identifier?: string
          ip_address?: string | null
          success?: boolean
          user_agent?: string | null
        }
        Relationships: []
      }
      media: {
        Row: {
          bucket: string
          created_at: string | null
          duration: number | null
          height: number | null
          id: string
          metadata: Json | null
          owner: string | null
          path: string
          size: number | null
          type: string | null
          width: number | null
        }
        Insert: {
          bucket: string
          created_at?: string | null
          duration?: number | null
          height?: number | null
          id?: string
          metadata?: Json | null
          owner?: string | null
          path: string
          size?: number | null
          type?: string | null
          width?: number | null
        }
        Update: {
          bucket?: string
          created_at?: string | null
          duration?: number | null
          height?: number | null
          id?: string
          metadata?: Json | null
          owner?: string | null
          path?: string
          size?: number | null
          type?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "media_owner_fkey"
            columns: ["owner"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_owner_fkey"
            columns: ["owner"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_owner_fkey"
            columns: ["owner"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_owner_fkey"
            columns: ["owner"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      message_deletions: {
        Row: {
          deleted_at: string | null
          id: string
          message_id: string
          user_id: string
        }
        Insert: {
          deleted_at?: string | null
          id?: string
          message_id: string
          user_id: string
        }
        Update: {
          deleted_at?: string | null
          id?: string
          message_id?: string
          user_id?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          content: string | null
          conversation_id: string | null
          created_at: string | null
          delivered_at: string | null
          edited: boolean | null
          id: string
          is_delivered: boolean | null
          is_read: boolean | null
          metadata: Json | null
          read_at: string | null
          sender_id: string | null
        }
        Insert: {
          content?: string | null
          conversation_id?: string | null
          created_at?: string | null
          delivered_at?: string | null
          edited?: boolean | null
          id?: string
          is_delivered?: boolean | null
          is_read?: boolean | null
          metadata?: Json | null
          read_at?: string | null
          sender_id?: string | null
        }
        Update: {
          content?: string | null
          conversation_id?: string | null
          created_at?: string | null
          delivered_at?: string | null
          edited?: boolean | null
          id?: string
          is_delivered?: boolean | null
          is_read?: boolean | null
          metadata?: Json | null
          read_at?: string | null
          sender_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string | null
          data: Json | null
          id: string
          read: boolean | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string | null
          data?: Json | null
          id?: string
          read?: boolean | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string | null
          data?: Json | null
          id?: string
          read?: boolean | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      novachat_settings: {
        Row: {
          created_at: string
          custom_system_prompt: string | null
          id: string
          is_pro: boolean
          memory_facts: string | null
          preferred_model: string
          pro_expires_at: string | null
          show_reasoning: boolean
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string
          user_id: string
          voice_enabled: boolean
        }
        Insert: {
          created_at?: string
          custom_system_prompt?: string | null
          id?: string
          is_pro?: boolean
          memory_facts?: string | null
          preferred_model?: string
          pro_expires_at?: string | null
          show_reasoning?: boolean
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id: string
          voice_enabled?: boolean
        }
        Update: {
          created_at?: string
          custom_system_prompt?: string | null
          id?: string
          is_pro?: boolean
          memory_facts?: string | null
          preferred_model?: string
          pro_expires_at?: string | null
          show_reasoning?: boolean
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string
          user_id?: string
          voice_enabled?: boolean
        }
        Relationships: []
      }
      novachat_usage: {
        Row: {
          created_at: string
          id: string
          message_count: number
          updated_at: string
          usage_date: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          message_count?: number
          updated_at?: string
          usage_date?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message_count?: number
          updated_at?: string
          usage_date?: string
          user_id?: string
        }
        Relationships: []
      }
      page_blocked_users: {
        Row: {
          blocked_at: string | null
          blocked_by: string | null
          id: string
          page_id: string
          reason: string | null
          user_id: string
        }
        Insert: {
          blocked_at?: string | null
          blocked_by?: string | null
          id?: string
          page_id: string
          reason?: string | null
          user_id: string
        }
        Update: {
          blocked_at?: string | null
          blocked_by?: string | null
          id?: string
          page_id?: string
          reason?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "page_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_blocked_by_fkey"
            columns: ["blocked_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "pages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_blocked_users_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      page_followers: {
        Row: {
          created_at: string | null
          id: string
          page_id: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          page_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          page_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "page_followers_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "pages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_followers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_followers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_followers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_followers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      page_insights: {
        Row: {
          created_at: string | null
          date: string
          engagement: number | null
          id: string
          new_followers: number | null
          page_id: string
          page_views: number | null
          post_impressions: number | null
          reach: number | null
          unfollowers: number | null
        }
        Insert: {
          created_at?: string | null
          date?: string
          engagement?: number | null
          id?: string
          new_followers?: number | null
          page_id: string
          page_views?: number | null
          post_impressions?: number | null
          reach?: number | null
          unfollowers?: number | null
        }
        Update: {
          created_at?: string | null
          date?: string
          engagement?: number | null
          id?: string
          new_followers?: number | null
          page_id?: string
          page_views?: number | null
          post_impressions?: number | null
          reach?: number | null
          unfollowers?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "page_insights_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "pages"
            referencedColumns: ["id"]
          },
        ]
      }
      page_posts: {
        Row: {
          comments_count: number | null
          content: string
          created_at: string | null
          engagement_count: number | null
          id: string
          image_url: string | null
          is_published: boolean | null
          likes_count: number | null
          media_urls: string[] | null
          page_id: string
          posted_by: string
          published_at: string | null
          reach_count: number | null
          scheduled_at: string | null
          shares_count: number | null
          updated_at: string | null
        }
        Insert: {
          comments_count?: number | null
          content: string
          created_at?: string | null
          engagement_count?: number | null
          id?: string
          image_url?: string | null
          is_published?: boolean | null
          likes_count?: number | null
          media_urls?: string[] | null
          page_id: string
          posted_by: string
          published_at?: string | null
          reach_count?: number | null
          scheduled_at?: string | null
          shares_count?: number | null
          updated_at?: string | null
        }
        Update: {
          comments_count?: number | null
          content?: string
          created_at?: string | null
          engagement_count?: number | null
          id?: string
          image_url?: string | null
          is_published?: boolean | null
          likes_count?: number | null
          media_urls?: string[] | null
          page_id?: string
          posted_by?: string
          published_at?: string | null
          reach_count?: number | null
          scheduled_at?: string | null
          shares_count?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "page_posts_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "pages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_posts_posted_by_fkey"
            columns: ["posted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_posts_posted_by_fkey"
            columns: ["posted_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_posts_posted_by_fkey"
            columns: ["posted_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_posts_posted_by_fkey"
            columns: ["posted_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      page_roles: {
        Row: {
          assigned_at: string | null
          assigned_by: string | null
          id: string
          page_id: string
          role: Database["public"]["Enums"]["page_role"]
          user_id: string
        }
        Insert: {
          assigned_at?: string | null
          assigned_by?: string | null
          id?: string
          page_id: string
          role?: Database["public"]["Enums"]["page_role"]
          user_id: string
        }
        Update: {
          assigned_at?: string | null
          assigned_by?: string | null
          id?: string
          page_id?: string
          role?: Database["public"]["Enums"]["page_role"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "page_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_page_id_fkey"
            columns: ["page_id"]
            isOneToOne: false
            referencedRelation: "pages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "page_roles_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pages: {
        Row: {
          about: string | null
          avatar_url: string | null
          category: string | null
          cover_url: string | null
          created_at: string | null
          created_by: string | null
          email: string | null
          followers_count: number | null
          hours: string | null
          id: string
          location: string | null
          name: string
          phone: string | null
          slug: string | null
          updated_at: string | null
          verified: boolean | null
          website: string | null
        }
        Insert: {
          about?: string | null
          avatar_url?: string | null
          category?: string | null
          cover_url?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          followers_count?: number | null
          hours?: string | null
          id?: string
          location?: string | null
          name: string
          phone?: string | null
          slug?: string | null
          updated_at?: string | null
          verified?: boolean | null
          website?: string | null
        }
        Update: {
          about?: string | null
          avatar_url?: string | null
          category?: string | null
          cover_url?: string | null
          created_at?: string | null
          created_by?: string | null
          email?: string | null
          followers_count?: number | null
          hours?: string | null
          id?: string
          location?: string | null
          name?: string
          phone?: string | null
          slug?: string | null
          updated_at?: string | null
          verified?: boolean | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pages_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payout_requests: {
        Row: {
          amount_cents: number
          channel_id: string
          id: string
          payout_details: Json | null
          payout_method: string | null
          processed_at: string | null
          requested_at: string | null
          status: string | null
        }
        Insert: {
          amount_cents: number
          channel_id: string
          id?: string
          payout_details?: Json | null
          payout_method?: string | null
          processed_at?: string | null
          requested_at?: string | null
          status?: string | null
        }
        Update: {
          amount_cents?: number
          channel_id?: string
          id?: string
          payout_details?: Json | null
          payout_method?: string | null
          processed_at?: string | null
          requested_at?: string | null
          status?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payout_requests_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      playlist_items: {
        Row: {
          added_at: string | null
          id: string
          playlist_id: string
          position: number | null
          video_id: string
        }
        Insert: {
          added_at?: string | null
          id?: string
          playlist_id: string
          position?: number | null
          video_id: string
        }
        Update: {
          added_at?: string | null
          id?: string
          playlist_id?: string
          position?: number | null
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "playlist_items_playlist_id_fkey"
            columns: ["playlist_id"]
            isOneToOne: false
            referencedRelation: "playlists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "playlist_items_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      playlist_videos: {
        Row: {
          added_at: string
          id: string
          playlist_id: string
          position: number
          video_id: string
        }
        Insert: {
          added_at?: string
          id?: string
          playlist_id: string
          position?: number
          video_id: string
        }
        Update: {
          added_at?: string
          id?: string
          playlist_id?: string
          position?: number
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "playlist_videos_playlist_id_fkey"
            columns: ["playlist_id"]
            isOneToOne: false
            referencedRelation: "playlists"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "playlist_videos_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      playlists: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          is_public: boolean | null
          thumbnail_url: string | null
          title: string
          updated_at: string | null
          user_id: string
          video_count: number | null
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_public?: boolean | null
          thumbnail_url?: string | null
          title: string
          updated_at?: string | null
          user_id: string
          video_count?: number | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_public?: boolean | null
          thumbnail_url?: string | null
          title?: string
          updated_at?: string | null
          user_id?: string
          video_count?: number | null
        }
        Relationships: []
      }
      poll_options: {
        Row: {
          created_at: string
          id: string
          option_text: string
          position: number
          post_id: string
          vote_count: number
        }
        Insert: {
          created_at?: string
          id?: string
          option_text: string
          position?: number
          post_id: string
          vote_count?: number
        }
        Update: {
          created_at?: string
          id?: string
          option_text?: string
          position?: number
          post_id?: string
          vote_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "poll_options_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      poll_votes: {
        Row: {
          created_at: string
          id: string
          option_id: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          option_id: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          option_id?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "poll_votes_option_id_fkey"
            columns: ["option_id"]
            isOneToOne: false
            referencedRelation: "poll_options"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "poll_votes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      post_media: {
        Row: {
          id: string
          media_id: string | null
          ordinal: number | null
          post_id: string | null
        }
        Insert: {
          id?: string
          media_id?: string | null
          ordinal?: number | null
          post_id?: string | null
        }
        Update: {
          id?: string
          media_id?: string | null
          ordinal?: number | null
          post_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "post_media_media_id_fkey"
            columns: ["media_id"]
            isOneToOne: false
            referencedRelation: "media"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_media_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          comments_count: number | null
          content: string
          created_at: string | null
          edited: boolean | null
          edited_at: string | null
          id: string
          image_url: string | null
          likes_count: number | null
          media_urls: string[] | null
          metadata: Json | null
          parent_post: string | null
          pinned: boolean | null
          poll_data: Json | null
          shares_count: number | null
          type: string | null
          user_id: string
          visibility: string | null
        }
        Insert: {
          comments_count?: number | null
          content: string
          created_at?: string | null
          edited?: boolean | null
          edited_at?: string | null
          id?: string
          image_url?: string | null
          likes_count?: number | null
          media_urls?: string[] | null
          metadata?: Json | null
          parent_post?: string | null
          pinned?: boolean | null
          poll_data?: Json | null
          shares_count?: number | null
          type?: string | null
          user_id: string
          visibility?: string | null
        }
        Update: {
          comments_count?: number | null
          content?: string
          created_at?: string | null
          edited?: boolean | null
          edited_at?: string | null
          id?: string
          image_url?: string | null
          likes_count?: number | null
          media_urls?: string[] | null
          metadata?: Json | null
          parent_post?: string | null
          pinned?: boolean | null
          poll_data?: Json | null
          shares_count?: number | null
          type?: string | null
          user_id?: string
          visibility?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "posts_parent_post_fkey"
            columns: ["parent_post"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_activities: {
        Row: {
          activity_type: string
          content: string | null
          created_at: string | null
          id: string
          metadata: Json | null
          user_id: string
        }
        Insert: {
          activity_type: string
          content?: string | null
          created_at?: string | null
          id?: string
          metadata?: Json | null
          user_id: string
        }
        Update: {
          activity_type?: string
          content?: string | null
          created_at?: string | null
          id?: string
          metadata?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_activities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_activities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_activities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_activities_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profile_field_privacy: {
        Row: {
          created_at: string | null
          field_name: string
          id: string
          updated_at: string | null
          user_id: string
          visibility: string
        }
        Insert: {
          created_at?: string | null
          field_name: string
          id?: string
          updated_at?: string | null
          user_id: string
          visibility?: string
        }
        Update: {
          created_at?: string | null
          field_name?: string
          id?: string
          updated_at?: string | null
          user_id?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "profile_field_privacy_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_field_privacy_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_field_privacy_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profile_field_privacy_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          about_me: string | null
          avatar_url: string | null
          bio: string | null
          birthdate: string | null
          cover_url: string | null
          created_at: string | null
          current_city: string | null
          deactivated_at: string | null
          display_name: string
          education: string | null
          facebook_url: string | null
          gender: string | null
          hobbies: string[] | null
          hometown: string | null
          id: string
          instagram_url: string | null
          is_deactivated: boolean
          is_verified: boolean | null
          last_login: string | null
          location: string | null
          phone: string | null
          phone_number: string | null
          privacy: Json | null
          provider: string | null
          relationship_status: string | null
          twitter_url: string | null
          updated_at: string | null
          username: string
          website: string | null
          work: string | null
        }
        Insert: {
          about_me?: string | null
          avatar_url?: string | null
          bio?: string | null
          birthdate?: string | null
          cover_url?: string | null
          created_at?: string | null
          current_city?: string | null
          deactivated_at?: string | null
          display_name: string
          education?: string | null
          facebook_url?: string | null
          gender?: string | null
          hobbies?: string[] | null
          hometown?: string | null
          id: string
          instagram_url?: string | null
          is_deactivated?: boolean
          is_verified?: boolean | null
          last_login?: string | null
          location?: string | null
          phone?: string | null
          phone_number?: string | null
          privacy?: Json | null
          provider?: string | null
          relationship_status?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username: string
          website?: string | null
          work?: string | null
        }
        Update: {
          about_me?: string | null
          avatar_url?: string | null
          bio?: string | null
          birthdate?: string | null
          cover_url?: string | null
          created_at?: string | null
          current_city?: string | null
          deactivated_at?: string | null
          display_name?: string
          education?: string | null
          facebook_url?: string | null
          gender?: string | null
          hobbies?: string[] | null
          hometown?: string | null
          id?: string
          instagram_url?: string | null
          is_deactivated?: boolean
          is_verified?: boolean | null
          last_login?: string | null
          location?: string | null
          phone?: string | null
          phone_number?: string | null
          privacy?: Json | null
          provider?: string | null
          relationship_status?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username?: string
          website?: string | null
          work?: string | null
        }
        Relationships: []
      }
      promotions: {
        Row: {
          admin_notes: string | null
          amount: number
          business_name: string
          caption: string | null
          country: string | null
          created_at: string
          currency: string
          duration: number
          email: string | null
          id: string
          media_type: string
          media_url: string
          payment_gateway: string
          payment_id: string | null
          payment_status: string
          status: string
          target_link: string | null
          type: string
          updated_at: string
          user_id: string
          whatsapp: string
        }
        Insert: {
          admin_notes?: string | null
          amount: number
          business_name: string
          caption?: string | null
          country?: string | null
          created_at?: string
          currency?: string
          duration: number
          email?: string | null
          id?: string
          media_type: string
          media_url: string
          payment_gateway?: string
          payment_id?: string | null
          payment_status?: string
          status?: string
          target_link?: string | null
          type?: string
          updated_at?: string
          user_id: string
          whatsapp: string
        }
        Update: {
          admin_notes?: string | null
          amount?: number
          business_name?: string
          caption?: string | null
          country?: string | null
          created_at?: string
          currency?: string
          duration?: number
          email?: string | null
          id?: string
          media_type?: string
          media_url?: string
          payment_gateway?: string
          payment_id?: string | null
          payment_status?: string
          status?: string
          target_link?: string | null
          type?: string
          updated_at?: string
          user_id?: string
          whatsapp?: string
        }
        Relationships: []
      }
      push_delivery_log: {
        Row: {
          created_at: string
          device_id: string | null
          error_code: string | null
          error_detail: string | null
          id: string
          notification_id: string
          status: string
          token: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          device_id?: string | null
          error_code?: string | null
          error_detail?: string | null
          id?: string
          notification_id: string
          status: string
          token: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          device_id?: string | null
          error_code?: string | null
          error_detail?: string | null
          id?: string
          notification_id?: string
          status?: string
          token?: string
          user_id?: string | null
        }
        Relationships: []
      }
      push_tokens: {
        Row: {
          app_version: string | null
          created_at: string
          device_id: string | null
          device_label: string | null
          enabled: boolean
          id: string
          last_seen_at: string
          platform: string
          token: string
          updated_at: string
          user_id: string
        }
        Insert: {
          app_version?: string | null
          created_at?: string
          device_id?: string | null
          device_label?: string | null
          enabled?: boolean
          id?: string
          last_seen_at?: string
          platform: string
          token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          app_version?: string | null
          created_at?: string
          device_id?: string | null
          device_label?: string | null
          enabled?: boolean
          id?: string
          last_seen_at?: string
          platform?: string
          token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      reader_bookmarks: {
        Row: {
          book_id: string
          color: string | null
          created_at: string
          id: string
          label: string | null
          location: Json
          user_id: string
        }
        Insert: {
          book_id: string
          color?: string | null
          created_at?: string
          id?: string
          label?: string | null
          location: Json
          user_id: string
        }
        Update: {
          book_id?: string
          color?: string | null
          created_at?: string
          id?: string
          label?: string | null
          location?: Json
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "reader_bookmarks_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          created_at: string | null
          id: string
          payload: Json | null
          reason: string | null
          reporter: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string | null
          target_id: string
          target_type: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          payload?: Json | null
          reason?: string | null
          reporter?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          target_id: string
          target_type: string
        }
        Update: {
          created_at?: string | null
          id?: string
          payload?: Json | null
          reason?: string | null
          reporter?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          target_id?: string
          target_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_reporter_fkey"
            columns: ["reporter"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reporter_fkey"
            columns: ["reporter"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reporter_fkey"
            columns: ["reporter"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reporter_fkey"
            columns: ["reporter"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      revenue_transactions: {
        Row: {
          amount_cents: number
          channel_id: string
          created_at: string | null
          description: string | null
          id: string
          type: string
          video_id: string | null
        }
        Insert: {
          amount_cents?: number
          channel_id: string
          created_at?: string | null
          description?: string | null
          id?: string
          type: string
          video_id?: string | null
        }
        Update: {
          amount_cents?: number
          channel_id?: string
          created_at?: string | null
          description?: string | null
          id?: string
          type?: string
          video_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "revenue_transactions_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "revenue_transactions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      rewarded_ad_unlocks: {
        Row: {
          consumed_count: number
          created_at: string
          expires_at: string | null
          id: string
          resource_id: string | null
          reward_type: string
          reward_value: number
          user_id: string
        }
        Insert: {
          consumed_count?: number
          created_at?: string
          expires_at?: string | null
          id?: string
          resource_id?: string | null
          reward_type: string
          reward_value?: number
          user_id: string
        }
        Update: {
          consumed_count?: number
          created_at?: string
          expires_at?: string | null
          id?: string
          resource_id?: string | null
          reward_type?: string
          reward_value?: number
          user_id?: string
        }
        Relationships: []
      }
      saved_books: {
        Row: {
          book_id: string
          created_at: string | null
          id: string
          user_id: string
        }
        Insert: {
          book_id: string
          created_at?: string | null
          id?: string
          user_id: string
        }
        Update: {
          book_id?: string
          created_at?: string | null
          id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_books_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_posts: {
        Row: {
          created_at: string
          group_post_id: string | null
          id: string
          post_id: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_posts_group_post_id_fkey"
            columns: ["group_post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_posts_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "saved_posts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_videos: {
        Row: {
          id: string
          saved_at: string | null
          user_id: string
          video_id: string
        }
        Insert: {
          id?: string
          saved_at?: string | null
          user_id: string
          video_id: string
        }
        Update: {
          id?: string
          saved_at?: string | null
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_videos_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      security_audit_log: {
        Row: {
          created_at: string
          event_type: string
          id: string
          metadata: Json
          resource_id: string | null
          resource_type: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          metadata?: Json
          resource_id?: string | null
          resource_type: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          metadata?: Json
          resource_id?: string | null
          resource_type?: string
          user_id?: string | null
        }
        Relationships: []
      }
      shares: {
        Row: {
          comment: string | null
          created_at: string | null
          group_post_id: string | null
          id: string
          post_id: string | null
          user_id: string
        }
        Insert: {
          comment?: string | null
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          user_id: string
        }
        Update: {
          comment?: string | null
          created_at?: string | null
          group_post_id?: string | null
          id?: string
          post_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shares_group_post_id_fkey"
            columns: ["group_post_id"]
            isOneToOne: false
            referencedRelation: "group_posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shares_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shares_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shares_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shares_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shares_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stories: {
        Row: {
          background_color: string | null
          caption: string | null
          created_at: string
          expires_at: string
          id: string
          media_type: string
          media_url: string
          privacy: string | null
          story_type: string | null
          text_content: string | null
          user_id: string
          views_count: number | null
        }
        Insert: {
          background_color?: string | null
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_type?: string
          media_url: string
          privacy?: string | null
          story_type?: string | null
          text_content?: string | null
          user_id: string
          views_count?: number | null
        }
        Update: {
          background_color?: string | null
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_type?: string
          media_url?: string
          privacy?: string | null
          story_type?: string | null
          text_content?: string | null
          user_id?: string
          views_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "stories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      story_reactions: {
        Row: {
          created_at: string
          id: string
          reaction_type: string
          story_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          reaction_type?: string
          story_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          reaction_type?: string
          story_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_reactions_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
        ]
      }
      story_replies: {
        Row: {
          created_at: string
          id: string
          message: string
          recipient_id: string
          sender_id: string
          story_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          message: string
          recipient_id: string
          sender_id: string
          story_id: string
        }
        Update: {
          created_at?: string
          id?: string
          message?: string
          recipient_id?: string
          sender_id?: string
          story_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_replies_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
        ]
      }
      story_views: {
        Row: {
          id: string
          story_id: string
          viewed_at: string
          viewer_id: string
        }
        Insert: {
          id?: string
          story_id: string
          viewed_at?: string
          viewer_id: string
        }
        Update: {
          id?: string
          story_id?: string
          viewed_at?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_views_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_views_viewer_id_fkey"
            columns: ["viewer_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          channel_id: string
          created_at: string | null
          id: string
          notification_level: string | null
          user_id: string
        }
        Insert: {
          channel_id: string
          created_at?: string | null
          id?: string
          notification_level?: string | null
          user_id: string
        }
        Update: {
          channel_id?: string
          created_at?: string | null
          id?: string
          notification_level?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      superchats: {
        Row: {
          amount_cents: number
          channel_id: string
          color: string | null
          created_at: string | null
          id: string
          message: string | null
          user_id: string
          video_id: string
        }
        Insert: {
          amount_cents: number
          channel_id: string
          color?: string | null
          created_at?: string | null
          id?: string
          message?: string | null
          user_id: string
          video_id: string
        }
        Update: {
          amount_cents?: number
          channel_id?: string
          color?: string | null
          created_at?: string | null
          id?: string
          message?: string | null
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "superchats_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "superchats_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      transcoding_jobs: {
        Row: {
          completed_at: string | null
          created_at: string | null
          error_message: string | null
          id: string
          mux_asset_id: string | null
          progress: number | null
          started_at: string | null
          status: string
          video_id: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string | null
          error_message?: string | null
          id?: string
          mux_asset_id?: string | null
          progress?: number | null
          started_at?: string | null
          status?: string
          video_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string | null
          error_message?: string | null
          id?: string
          mux_asset_id?: string | null
          progress?: number | null
          started_at?: string | null
          status?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "transcoding_jobs_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      user_ad_preferences: {
        Row: {
          blocked_category: string | null
          blocked_until: string
          created_at: string
          hidden_ad_id: string | null
          id: string
          user_id: string
        }
        Insert: {
          blocked_category?: string | null
          blocked_until?: string
          created_at?: string
          hidden_ad_id?: string | null
          id?: string
          user_id: string
        }
        Update: {
          blocked_category?: string | null
          blocked_until?: string
          created_at?: string
          hidden_ad_id?: string | null
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      user_blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string | null
          id: string
          reason: string | null
        }
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string | null
          id?: string
          reason?: string | null
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string | null
          id?: string
          reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_feed: {
        Row: {
          created_at: string | null
          id: string
          post_id: string | null
          score: number | null
          source_type: string | null
          user_id: string | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          post_id?: string | null
          score?: number | null
          source_type?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          id?: string
          post_id?: string | null
          score?: number | null
          source_type?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_feed_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_feed_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_feed_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_feed_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_feed_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_feedback: {
        Row: {
          category: string
          created_at: string | null
          id: string
          message: string
          status: string | null
          subject: string
          user_id: string
        }
        Insert: {
          category: string
          created_at?: string | null
          id?: string
          message: string
          status?: string | null
          subject: string
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string | null
          id?: string
          message?: string
          status?: string | null
          subject?: string
          user_id?: string
        }
        Relationships: []
      }
      user_interests: {
        Row: {
          category: string
          id: string
          score: number | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          category: string
          id?: string
          score?: number | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          category?: string
          id?: string
          score?: number | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      user_presence: {
        Row: {
          id: string
          is_online: boolean
          last_seen: string | null
          status: string | null
          user_id: string
        }
        Insert: {
          id?: string
          is_online?: boolean
          last_seen?: string | null
          status?: string | null
          user_id: string
        }
        Update: {
          id?: string
          is_online?: boolean
          last_seen?: string | null
          status?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_presence_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      user_sessions: {
        Row: {
          browser: string | null
          created_at: string | null
          device_info: string | null
          id: string
          ip_address: string | null
          is_current: boolean | null
          last_active: string | null
          location: string | null
          os: string | null
          session_token: string | null
          user_agent: string | null
          user_id: string
        }
        Insert: {
          browser?: string | null
          created_at?: string | null
          device_info?: string | null
          id?: string
          ip_address?: string | null
          is_current?: boolean | null
          last_active?: string | null
          location?: string | null
          os?: string | null
          session_token?: string | null
          user_agent?: string | null
          user_id: string
        }
        Update: {
          browser?: string | null
          created_at?: string | null
          device_info?: string | null
          id?: string
          ip_address?: string | null
          is_current?: boolean | null
          last_active?: string | null
          location?: string | null
          os?: string | null
          session_token?: string | null
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_public"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles_safe"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "user_sessions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "public_profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_settings: {
        Row: {
          created_at: string | null
          id: string
          last_seen_visibility: string | null
          online_status_visibility: string | null
          push_enabled: boolean
          read_receipts_enabled: boolean | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          last_seen_visibility?: string | null
          online_status_visibility?: string | null
          push_enabled?: boolean
          read_receipts_enabled?: boolean | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          last_seen_visibility?: string | null
          online_status_visibility?: string | null
          push_enabled?: boolean
          read_receipts_enabled?: boolean | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      video_analytics: {
        Row: {
          avg_view_duration_seconds: number | null
          comments: number | null
          date: string
          dislikes: number | null
          estimated_revenue_cents: number | null
          id: string
          likes: number | null
          shares: number | null
          video_id: string
          views: number | null
          watch_time_seconds: number | null
        }
        Insert: {
          avg_view_duration_seconds?: number | null
          comments?: number | null
          date?: string
          dislikes?: number | null
          estimated_revenue_cents?: number | null
          id?: string
          likes?: number | null
          shares?: number | null
          video_id: string
          views?: number | null
          watch_time_seconds?: number | null
        }
        Update: {
          avg_view_duration_seconds?: number | null
          comments?: number | null
          date?: string
          dislikes?: number | null
          estimated_revenue_cents?: number | null
          id?: string
          likes?: number | null
          shares?: number | null
          video_id?: string
          views?: number | null
          watch_time_seconds?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "video_analytics_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_categories: {
        Row: {
          created_at: string | null
          icon: string | null
          id: string
          name: string
          sort_order: number | null
        }
        Insert: {
          created_at?: string | null
          icon?: string | null
          id?: string
          name: string
          sort_order?: number | null
        }
        Update: {
          created_at?: string | null
          icon?: string | null
          id?: string
          name?: string
          sort_order?: number | null
        }
        Relationships: []
      }
      video_dislikes: {
        Row: {
          created_at: string | null
          id: string
          user_id: string
          video_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          user_id: string
          video_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_dislikes_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_interactions: {
        Row: {
          created_at: string
          id: string
          interaction_type: string
          metadata: Json | null
          user_id: string
          video_id: string
          watch_duration_seconds: number | null
        }
        Insert: {
          created_at?: string
          id?: string
          interaction_type: string
          metadata?: Json | null
          user_id: string
          video_id: string
          watch_duration_seconds?: number | null
        }
        Update: {
          created_at?: string
          id?: string
          interaction_type?: string
          metadata?: Json | null
          user_id?: string
          video_id?: string
          watch_duration_seconds?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "video_interactions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_management_requests: {
        Row: {
          admin_notes: string | null
          channel_id: string
          created_at: string | null
          id: string
          proposed_changes: Json | null
          reason: string
          request_type: string
          requested_by: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string | null
          video_id: string
        }
        Insert: {
          admin_notes?: string | null
          channel_id: string
          created_at?: string | null
          id?: string
          proposed_changes?: Json | null
          reason: string
          request_type: string
          requested_by: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          video_id: string
        }
        Update: {
          admin_notes?: string | null
          channel_id?: string
          created_at?: string | null
          id?: string
          proposed_changes?: Json | null
          reason?: string
          request_type?: string
          requested_by?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string | null
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_management_requests_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "video_management_requests_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_qualities: {
        Row: {
          bitrate: number | null
          created_at: string | null
          file_size: number | null
          height: number | null
          id: string
          resolution: string
          status: string
          video_id: string
          video_url: string
          width: number | null
        }
        Insert: {
          bitrate?: number | null
          created_at?: string | null
          file_size?: number | null
          height?: number | null
          id?: string
          resolution: string
          status?: string
          video_id: string
          video_url: string
          width?: number | null
        }
        Update: {
          bitrate?: number | null
          created_at?: string | null
          file_size?: number | null
          height?: number | null
          id?: string
          resolution?: string
          status?: string
          video_id?: string
          video_url?: string
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "video_qualities_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_views: {
        Row: {
          created_at: string | null
          id: string
          user_id: string | null
          video_id: string
          watch_time: number | null
        }
        Insert: {
          created_at?: string | null
          id?: string
          user_id?: string | null
          video_id: string
          watch_time?: number | null
        }
        Update: {
          created_at?: string | null
          id?: string
          user_id?: string | null
          video_id?: string
          watch_time?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "video_views_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      video_watch_sessions: {
        Row: {
          accepted_seconds: number
          content_seconds: number | null
          counted_view: boolean
          created_at: string
          duration_seconds: number | null
          id: string
          is_short: boolean
          max_position_seconds: number
          session_key: string
          updated_at: string
          user_id: string | null
          video_id: string
          watched_seconds: number
        }
        Insert: {
          accepted_seconds?: number
          content_seconds?: number | null
          counted_view?: boolean
          created_at?: string
          duration_seconds?: number | null
          id?: string
          is_short?: boolean
          max_position_seconds?: number
          session_key: string
          updated_at?: string
          user_id?: string | null
          video_id: string
          watched_seconds?: number
        }
        Update: {
          accepted_seconds?: number
          content_seconds?: number | null
          counted_view?: boolean
          created_at?: string
          duration_seconds?: number | null
          id?: string
          is_short?: boolean
          max_position_seconds?: number
          session_key?: string
          updated_at?: string
          user_id?: string | null
          video_id?: string
          watched_seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "video_watch_sessions_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      videos: {
        Row: {
          category: string | null
          channel_id: string
          comments_count: number | null
          created_at: string | null
          description: string | null
          duration: number | null
          engagement_score: number | null
          hls_url: string | null
          id: string
          is_short: boolean | null
          likes_count: number | null
          tags: string[] | null
          thumbnail_url: string | null
          title: string
          transcoding_status: string | null
          trending_score: number | null
          video_url: string | null
          views_count: number | null
        }
        Insert: {
          category?: string | null
          channel_id: string
          comments_count?: number | null
          created_at?: string | null
          description?: string | null
          duration?: number | null
          engagement_score?: number | null
          hls_url?: string | null
          id?: string
          is_short?: boolean | null
          likes_count?: number | null
          tags?: string[] | null
          thumbnail_url?: string | null
          title: string
          transcoding_status?: string | null
          trending_score?: number | null
          video_url?: string | null
          views_count?: number | null
        }
        Update: {
          category?: string | null
          channel_id?: string
          comments_count?: number | null
          created_at?: string | null
          description?: string | null
          duration?: number | null
          engagement_score?: number | null
          hls_url?: string | null
          id?: string
          is_short?: boolean | null
          likes_count?: number | null
          tags?: string[] | null
          thumbnail_url?: string | null
          title?: string
          transcoding_status?: string | null
          trending_score?: number | null
          video_url?: string | null
          views_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "videos_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "channels"
            referencedColumns: ["id"]
          },
        ]
      }
      watch_history: {
        Row: {
          id: string
          progress: number | null
          user_id: string
          video_id: string
          watch_duration_seconds: number | null
          watch_percentage: number | null
          watched_at: string | null
        }
        Insert: {
          id?: string
          progress?: number | null
          user_id: string
          video_id: string
          watch_duration_seconds?: number | null
          watch_percentage?: number | null
          watched_at?: string | null
        }
        Update: {
          id?: string
          progress?: number | null
          user_id?: string
          video_id?: string
          watch_duration_seconds?: number | null
          watch_percentage?: number | null
          watched_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "watch_history_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      watch_later: {
        Row: {
          added_at: string | null
          id: string
          user_id: string
          video_id: string
        }
        Insert: {
          added_at?: string | null
          id?: string
          user_id: string
          video_id: string
        }
        Update: {
          added_at?: string | null
          id?: string
          user_id?: string
          video_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "watch_later_video_id_fkey"
            columns: ["video_id"]
            isOneToOne: false
            referencedRelation: "videos"
            referencedColumns: ["id"]
          },
        ]
      }
      pdf_document_chapters: {
        Row: {
          block_count: number
          blocks_json: Json
          book_id: string
          chapter_id: string
          chapter_index: number
          char_count: number
          created_at: string
          document_version_id: string
          end_page: number
          id: string
          level: number
          search_text: string
          start_page: number
          title: string
        }
        Insert: {
          block_count?: number
          blocks_json?: Json
          book_id: string
          chapter_id: string
          chapter_index: number
          char_count?: number
          created_at?: string
          document_version_id: string
          end_page?: number
          id?: string
          level?: number
          search_text?: string
          start_page?: number
          title: string
        }
        Update: {
          block_count?: number
          blocks_json?: Json
          book_id?: string
          chapter_id?: string
          chapter_index?: number
          char_count?: number
          created_at?: string
          document_version_id?: string
          end_page?: number
          id?: string
          level?: number
          search_text?: string
          start_page?: number
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "pdf_document_chapters_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pdf_document_chapters_document_version_id_fkey"
            columns: ["document_version_id"]
            isOneToOne: false
            referencedRelation: "pdf_document_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      pdf_document_versions: {
        Row: {
          book_id: string
          chapter_count: number
          created_at: string
          created_by: string | null
          dir: string
          error_message: string | null
          id: string
          is_active: boolean
          language: string
          manifest_json: Json
          ocr_used: boolean
          schema_version: number
          source_hash: string
          source_type: string
          source_url: string
          status: string
          total_blocks: number
          total_pages: number
          updated_at: string
          version: number
        }
        Insert: {
          book_id: string
          chapter_count?: number
          created_at?: string
          created_by?: string | null
          dir?: string
          error_message?: string | null
          id?: string
          is_active?: boolean
          language?: string
          manifest_json?: Json
          ocr_used?: boolean
          schema_version?: number
          source_hash: string
          source_type?: string
          source_url: string
          status?: string
          total_blocks?: number
          total_pages?: number
          updated_at?: string
          version?: number
        }
        Update: {
          book_id?: string
          chapter_count?: number
          created_at?: string
          created_by?: string | null
          dir?: string
          error_message?: string | null
          id?: string
          is_active?: boolean
          language?: string
          manifest_json?: Json
          ocr_used?: boolean
          schema_version?: number
          source_hash?: string
          source_type?: string
          source_url?: string
          status?: string
          total_blocks?: number
          total_pages?: number
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "pdf_document_versions_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
        ]
      }
      pdf_extraction_reports: {
        Row: {
          average_ocr_confidence: number | null
          book_id: string
          created_at: string
          dehyphenated_count: number
          digital_pages: number
          document_version_id: string
          duplicate_ratio: number
          footer_removed_count: number
          header_removed_count: number
          id: string
          low_confidence_blocks: number
          mixed_pages: number
          page_classifications_json: Json
          processing_ms: number
          scanned_pages: number
          total_pages: number
          unreadable_pages: number
          warnings_json: Json
        }
        Insert: {
          average_ocr_confidence?: number | null
          book_id: string
          created_at?: string
          dehyphenated_count?: number
          digital_pages?: number
          document_version_id: string
          duplicate_ratio?: number
          footer_removed_count?: number
          header_removed_count?: number
          id?: string
          low_confidence_blocks?: number
          mixed_pages?: number
          page_classifications_json?: Json
          processing_ms?: number
          scanned_pages?: number
          total_pages?: number
          unreadable_pages?: number
          warnings_json?: Json
        }
        Update: {
          average_ocr_confidence?: number | null
          book_id?: string
          created_at?: string
          dehyphenated_count?: number
          digital_pages?: number
          document_version_id?: string
          duplicate_ratio?: number
          footer_removed_count?: number
          header_removed_count?: number
          id?: string
          low_confidence_blocks?: number
          mixed_pages?: number
          page_classifications_json?: Json
          processing_ms?: number
          scanned_pages?: number
          total_pages?: number
          unreadable_pages?: number
          warnings_json?: Json
        }
        Relationships: [
          {
            foreignKeyName: "pdf_extraction_reports_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pdf_extraction_reports_document_version_id_fkey"
            columns: ["document_version_id"]
            isOneToOne: false
            referencedRelation: "pdf_document_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      pdf_processing_jobs: {
        Row: {
          book_id: string
          completed_at: string | null
          created_at: string
          document_version_id: string | null
          error_message: string | null
          force_reprocess: boolean
          id: string
          ocr_language: string | null
          processed_pages: number
          progress: number
          requested_by: string | null
          source_hash: string
          source_url: string
          stage: string
          started_at: string | null
          status: string
          total_pages: number
          updated_at: string
        }
        Insert: {
          book_id: string
          completed_at?: string | null
          created_at?: string
          document_version_id?: string | null
          error_message?: string | null
          force_reprocess?: boolean
          id?: string
          ocr_language?: string | null
          processed_pages?: number
          progress?: number
          requested_by?: string | null
          source_hash: string
          source_url: string
          stage?: string
          started_at?: string | null
          status?: string
          total_pages?: number
          updated_at?: string
        }
        Update: {
          book_id?: string
          completed_at?: string | null
          created_at?: string
          document_version_id?: string | null
          error_message?: string | null
          force_reprocess?: boolean
          id?: string
          ocr_language?: string | null
          processed_pages?: number
          progress?: number
          requested_by?: string | null
          source_hash?: string
          source_url?: string
          stage?: string
          started_at?: string | null
          status?: string
          total_pages?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pdf_processing_jobs_book_id_fkey"
            columns: ["book_id"]
            isOneToOne: false
            referencedRelation: "books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pdf_processing_jobs_document_version_id_fkey"
            columns: ["document_version_id"]
            isOneToOne: false
            referencedRelation: "pdf_document_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      user_reader_preferences: {
        Row: {
          id: string
          settings: Json
          updated_at: string
          user_id: string
        }
        Insert: {
          id?: string
          settings?: Json
          updated_at?: string
          user_id: string
        }
        Update: {
          id?: string
          settings?: Json
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      profiles_public: {
        Row: {
          about_me: string | null
          avatar_url: string | null
          bio: string | null
          cover_url: string | null
          created_at: string | null
          current_city: string | null
          display_name: string | null
          education: string | null
          facebook_url: string | null
          hobbies: string[] | null
          hometown: string | null
          id: string | null
          instagram_url: string | null
          is_deactivated: boolean | null
          is_verified: boolean | null
          location: string | null
          provider: string | null
          twitter_url: string | null
          updated_at: string | null
          username: string | null
          website: string | null
          work: string | null
        }
        Insert: {
          about_me?: string | null
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          current_city?: string | null
          display_name?: string | null
          education?: string | null
          facebook_url?: string | null
          hobbies?: string[] | null
          hometown?: string | null
          id?: string | null
          instagram_url?: string | null
          is_deactivated?: boolean | null
          is_verified?: boolean | null
          location?: string | null
          provider?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username?: string | null
          website?: string | null
          work?: string | null
        }
        Update: {
          about_me?: string | null
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          current_city?: string | null
          display_name?: string | null
          education?: string | null
          facebook_url?: string | null
          hobbies?: string[] | null
          hometown?: string | null
          id?: string | null
          instagram_url?: string | null
          is_deactivated?: boolean | null
          is_verified?: boolean | null
          location?: string | null
          provider?: string | null
          twitter_url?: string | null
          updated_at?: string | null
          username?: string | null
          website?: string | null
          work?: string | null
        }
        Relationships: []
      }
      profiles_safe: {
        Row: {
          avatar_url: string | null
          bio: string | null
          cover_url: string | null
          created_at: string | null
          display_name: string | null
          id: string | null
          is_verified: boolean | null
          provider: string | null
          username: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          display_name?: string | null
          id?: string | null
          is_verified?: boolean | null
          provider?: string | null
          username?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          display_name?: string | null
          id?: string | null
          is_verified?: boolean | null
          provider?: string | null
          username?: string | null
        }
        Relationships: []
      }
      public_profiles: {
        Row: {
          avatar_url: string | null
          bio: string | null
          cover_url: string | null
          created_at: string | null
          display_name: string | null
          id: string | null
          is_verified: boolean | null
          username: string | null
        }
        Insert: {
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          display_name?: string | null
          id?: string | null
          is_verified?: boolean | null
          username?: string | null
        }
        Update: {
          avatar_url?: string | null
          bio?: string | null
          cover_url?: string | null
          created_at?: string | null
          display_name?: string | null
          id?: string | null
          is_verified?: boolean | null
          username?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      accept_friend_request: {
        Args: { request_id: string }
        Returns: undefined
      }
      admin_approve_channel: {
        Args: { _channel_id: string }
        Returns: undefined
      }
      admin_approve_group_post: {
        Args: { p_admin_id: string; p_post_id: string }
        Returns: undefined
      }
      admin_block_group_user: {
        Args: {
          p_admin_id: string
          p_group_id: string
          p_reason?: string
          p_target_user_id: string
        }
        Returns: undefined
      }
      admin_reject_channel: {
        Args: { _channel_id: string; _reason: string }
        Returns: undefined
      }
      admin_reject_group_post: {
        Args: { p_admin_id: string; p_post_id: string }
        Returns: undefined
      }
      admin_remove_member: {
        Args: {
          p_admin_id: string
          p_group_id: string
          p_target_user_id: string
        }
        Returns: undefined
      }
      admin_update_member_role: {
        Args: {
          p_admin_id: string
          p_group_id: string
          p_new_role: string
          p_target_user_id: string
        }
        Returns: undefined
      }
      apply_for_partner: { Args: { _channel_id: string }; Returns: undefined }
      approve_group_join_request: {
        Args: { p_admin_id: string; p_request_id: string }
        Returns: undefined
      }
      are_friends: {
        Args: { _user1: string; _user2: string }
        Returns: boolean
      }
      calculate_friend_suggestions: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      calculate_trending_scores: { Args: never; Returns: undefined }
      can_view_private_profile_data: {
        Args: { _profile_owner_id: string; _viewer_id: string }
        Returns: boolean
      }
      check_and_increment_nova_usage: {
        Args: { _user_id: string }
        Returns: Json
      }
      check_book_duplicate: {
        Args: { _author?: string; _file_hash?: string; _title?: string }
        Returns: {
          author: string
          id: string
          match_type: string
          title: string
        }[]
      }
      check_rate_limit: {
        Args: { p_attempt_type: string; p_identifier: string }
        Returns: boolean
      }
      cleanup_expired_stories: { Args: never; Returns: undefined }
      comment_likes_count: { Args: { p_comment_id: string }; Returns: number }
      create_group_with_owner: {
        Args: {
          _avatar_url?: string
          _category?: string
          _country?: string
          _cover_url?: string
          _description?: string
          _language?: string
          _name: string
          _privacy?: string
          _rules?: string
        }
        Returns: {
          avatar_url: string | null
          category: string | null
          country: string | null
          cover_url: string | null
          created_at: string | null
          creator_id: string
          description: string | null
          id: string
          is_private: boolean | null
          language: string | null
          members_count: number | null
          name: string
          posts_count: number | null
          privacy: string | null
          require_join_approval: boolean | null
          require_post_approval: boolean | null
          rules: string | null
        }
        SetofOptions: {
          from: "*"
          to: "groups"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_notification: {
        Args: {
          notif_body?: string
          notif_data?: Json
          notif_title: string
          notif_type: string
          target_user_id: string
        }
        Returns: string
      }
      deactivate_my_account: { Args: never; Returns: undefined }
      decrement_book_comment_count: {
        Args: { p_book_id: string }
        Returns: undefined
      }
      decrement_book_likes: { Args: { book_id: string }; Returns: undefined }
      delete_email: {
        Args: { message_id: number; queue_name: string }
        Returns: boolean
      }
      delete_user_account: { Args: { p_user_id: string }; Returns: undefined }
      email_queue_dispatch: { Args: never; Returns: undefined }
      enqueue_email: {
        Args: { payload: Json; queue_name: string }
        Returns: number
      }
      generate_feed_for_user: {
        Args: { target_user_id: string }
        Returns: undefined
      }
      get_book_file_hash: { Args: { _book_id: string }; Returns: string }
      get_channel_watch_analytics: {
        Args: { _channel_id: string }
        Returns: {
          avg_percent_viewed: number
          avg_view_duration_seconds: number
          comments: number
          duration_seconds: number
          is_short: boolean
          likes: number
          title: string
          unique_viewers: number
          video_id: string
          views: number
          watch_seconds: number
        }[]
      }
      get_conversation_unread_counts: {
        Args: never
        Returns: {
          conversation_id: string
          unread_count: number
        }[]
      }
      get_group_role: {
        Args: { _group_id: string; _user_id: string }
        Returns: string
      }
      get_nova_usage_today: { Args: { _user_id: string }; Returns: Json }
      get_page_contact: {
        Args: { _page_id: string }
        Returns: {
          email: string
          phone: string
        }[]
      }
      get_my_status_views: {
        Args: { p_anonymous_device_id?: string | null }
        Returns: string[]
      }
      get_profile_private_fields: {
        Args: { _profile_id: string }
        Returns: Json
      }
      get_shared_ai_conversation: {
        Args: { _token: string }
        Returns: {
          created_at: string
          id: string
          messages: Json
          shared_at: string
          title: string
        }[]
      }
      get_user_presence_safe: {
        Args: { _target_user_id: string }
        Returns: {
          is_online: boolean
          last_seen: string
          status: string
          user_id: string
        }[]
      }
      get_visible_profile_fields: {
        Args: { _profile_owner_id: string; _viewer_id: string }
        Returns: Json
      }
      grant_rewarded_ad_unlock: {
        Args: {
          _expires_minutes?: number
          _resource_id?: string
          _reward_type: string
          _reward_value?: number
        }
        Returns: string
      }
      has_page_role: {
        Args: {
          _page_id: string
          _roles: Database["public"]["Enums"]["page_role"][]
          _user_id: string
        }
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_book_comment_count: {
        Args: { p_book_id: string }
        Returns: undefined
      }
      increment_book_downloads: {
        Args: { book_id: string }
        Returns: undefined
      }
      increment_book_likes: { Args: { book_id: string }; Returns: undefined }
      increment_book_views: { Args: { book_id: string }; Returns: undefined }
      increment_creator_badge_motions: {
        Args: { _channel_id: string }
        Returns: undefined
      }
      increment_member_warnings: {
        Args: { p_group_id: string; p_user_id: string }
        Returns: undefined
      }
      is_admin: { Args: { _user_id: string }; Returns: boolean }
      is_conversation_member: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      is_group_member: {
        Args: { _group_id: string; _user_id: string }
        Returns: boolean
      }
      is_group_public: { Args: { _group_id: string }; Returns: boolean }
      is_page_admin: {
        Args: { _page_id: string; _user_id: string }
        Returns: boolean
      }
      is_user_blocked: {
        Args: { _blocked_id: string; _blocker_id: string }
        Returns: boolean
      }
      log_security_event: {
        Args: {
          _event_type: string
          _metadata?: Json
          _resource_id?: string
          _resource_type: string
        }
        Returns: undefined
      }
      log_user_activity: {
        Args: {
          _activity_type: string
          _content: string
          _metadata?: Json
          _user_id: string
        }
        Returns: undefined
      }
      mark_all_conversations_read: { Args: never; Returns: number }
      mark_conversation_as_read: {
        Args: { _conversation_id: string }
        Returns: number
      }
      move_to_dlq: {
        Args: {
          dlq_name: string
          message_id: number
          payload: Json
          source_queue: string
        }
        Returns: number
      }
      process_book_auto_deletions: { Args: never; Returns: number }
      read_email_batch: {
        Args: { batch_size: number; queue_name: string; vt: number }
        Returns: {
          message: Json
          msg_id: number
          read_ct: number
        }[]
      }
      reconcile_anonymous_status_views: {
        Args: { p_anonymous_device_id: string }
        Returns: number
      }
      record_app_promotion_view: {
        Args: { p_promotion_id: string }
        Returns: number
      }
      record_status_view: {
        Args: {
          p_anonymous_device_id?: string | null
          p_promotion_id: string
        }
        Returns: Json
      }
      record_story_view: { Args: { p_story_id: string }; Returns: undefined }
      record_watch_progress: {
        Args: {
          _delta_seconds: number
          _duration_seconds?: number
          _is_short?: boolean
          _position_seconds: number
          _session_key: string
          _video_id: string
        }
        Returns: Json
      }
      record_watch_session: {
        Args: {
          _content_seconds?: number
          _position_seconds: number
          _session_key: string
          _total_seconds: number
          _video_id: string
          _viewer_id?: string
        }
        Returns: Json
      }
      refresh_friend_suggestions_for_active_users: {
        Args: never
        Returns: undefined
      }
      respond_message_request: {
        Args: { _accept: boolean; _conversation_id: string }
        Returns: undefined
      }
      set_video_reaction: {
        Args: { _reaction: string; _video_id: string }
        Returns: Json
      }
      subscribe_to_channel: {
        Args: { target_channel_id: string }
        Returns: undefined
      }
      unsubscribe_from_channel: {
        Args: { target_channel_id: string }
        Returns: undefined
      }
      upsert_current_session: {
        Args: {
          p_browser?: string
          p_device_info?: string
          p_os?: string
          p_session_token: string
          p_user_agent?: string
        }
        Returns: string
      }
      upsert_my_chat_privacy: {
        Args: {
          _last_seen?: string
          _online_status?: string
          _read_receipts?: boolean
        }
        Returns: {
          created_at: string | null
          id: string
          last_seen_visibility: string | null
          online_status_visibility: string | null
          push_enabled: boolean
          read_receipts_enabled: boolean | null
          updated_at: string | null
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "user_settings"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      verify_push_dispatch_secret: {
        Args: { _secret: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user"
      page_role: "admin" | "editor" | "moderator" | "advertiser" | "analyst"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user"],
      page_role: ["admin", "editor", "moderator", "advertiser", "analyst"],
    },
  },
} as const
