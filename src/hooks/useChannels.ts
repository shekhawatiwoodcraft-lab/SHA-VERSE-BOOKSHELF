import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { compressImage } from '@/lib/media/compressImage';
import { isSchemaMissingError, SCHEMA_SETUP_HINT } from '@/integrations/supabase/config';
import { useRealtimeScope } from '@/hooks/useRealtimeScope';
import { realtimeManager } from '@/lib/realtime/realtimeManager';
import { getSafeReplacedStoragePath, type ChannelPatch } from '@/lib/realtime/cachePatchers';
import { validateChannelName } from '@/modules/bookshelf/lib/channelNameRules';

export const useChannels = (channelType: 'books' = 'books') => {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { data: channels, isLoading } = useQuery({
    queryKey: ['channels', channelType],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('channels')
        .select('*')
        .eq('channel_type', channelType)
        .order('subscribers_count', { ascending: false });

      if (error) {
        if (isSchemaMissingError(error)) return [];
        throw error;
      }
      return data;
    },
  });

  const createChannel = useMutation({
    mutationFn: async ({
      name,
      description,
      channelType: type,
      avatarFile,
      bannerFile,
    }: {
      name: string;
      description?: string;
      channelType: 'books';
      avatarFile?: File;
      bannerFile?: File;
    }) => {
      if (!user) throw new Error('Not authenticated');
      const nameCheck = validateChannelName(name);
      if (!nameCheck.ok) throw new Error(nameCheck.error);

      let avatarUrl = null;
      let bannerUrl = null;

      if (avatarFile) {
        const img = await compressImage(avatarFile);
        const path = `${user.id}/avatar_${Date.now()}_${img.name}`;
        const { error } = await supabase.storage.from('avatars').upload(path, img);

        if (!error) {
          const { data } = supabase.storage.from('avatars').getPublicUrl(path);
          avatarUrl = data.publicUrl;
        }
      }

      if (bannerFile) {
        const img = await compressImage(bannerFile);
        const path = `${user.id}/banner_${Date.now()}_${img.name}`;
        const { error } = await supabase.storage.from('avatars').upload(path, img);

        if (!error) {
          const { data } = supabase.storage.from('avatars').getPublicUrl(path);
          bannerUrl = data.publicUrl;
        }
      }

      const { data, error } = await supabase
        .from('channels')
        .insert({
          name: nameCheck.name,
          description,
          user_id: user.id,
          channel_type: type,
          avatar_url: avatarUrl,
          banner_url: bannerUrl,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['my-channel'] });
      queryClient.invalidateQueries({ queryKey: ['channels'] });
      queryClient.invalidateQueries({ queryKey: ['my-author-channel'] });
      toast.success('Channel created successfully!');
    },
    onError: (error) => {
      if (isSchemaMissingError(error)) {
        toast.error(SCHEMA_SETUP_HINT);
        return;
      }
      toast.error('Failed to create channel: ' + error.message);
    },
  });

  return { channels, isLoading, createChannel };
};

export const useUpdateChannel = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      channelId,
      name,
      description,
      avatarUrl,
      bannerUrl,
      previousAvatarUrl,
      previousBannerUrl,
    }: {
      channelId: string;
      name?: string;
      description?: string;
      avatarUrl?: string;
      bannerUrl?: string;
      previousAvatarUrl?: string | null;
      previousBannerUrl?: string | null;
    }) => {
      const cachedChannel =
        queryClient.getQueryData<ChannelPatch>(['author-channel', channelId]) ??
        queryClient.getQueryData<ChannelPatch>(['channel-edit', channelId]);
      const oldAvatar = previousAvatarUrl !== undefined ? previousAvatarUrl : cachedChannel?.avatar_url;
      const oldBanner = previousBannerUrl !== undefined ? previousBannerUrl : cachedChannel?.banner_url;

      const updates: Record<string, unknown> = {};
      if (name !== undefined) {
        const nameCheck = validateChannelName(name);
        if (!nameCheck.ok) throw new Error(nameCheck.error);
        updates.name = nameCheck.name;
      }
      if (description !== undefined) updates.description = description;
      if (avatarUrl) updates.avatar_url = avatarUrl;
      if (bannerUrl) updates.banner_url = bannerUrl;

      const { data, error } = await supabase
        .from('channels')
        .update(updates as never)
        .eq('id', channelId)
        .select()
        .single();

      if (error) throw error;

      // Best-effort cleanup of replaced own storage files only AFTER DB update commits
      const pathsToRemove = [
        avatarUrl
          ? getSafeReplacedStoragePath({
              oldUrl: oldAvatar,
              newUrl: avatarUrl,
              bucket: 'avatars',
              userId: user?.id,
            })
          : null,
        bannerUrl
          ? getSafeReplacedStoragePath({
              oldUrl: oldBanner,
              newUrl: bannerUrl,
              bucket: 'avatars',
              userId: user?.id,
            })
          : null,
      ].filter((p): p is string => Boolean(p));

      if (pathsToRemove.length > 0) {
        try {
          await supabase.storage.from('avatars').remove(pathsToRemove);
        } catch {
          // Non-critical cleanup failure
        }
      }

      return data;
    },
    onSuccess: (data, variables) => {
      queryClient.setQueryData(['author-channel', variables.channelId], data);
      queryClient.setQueryData(['channel-edit', variables.channelId], data);
      realtimeManager.applyChannelChange('UPDATE', data as unknown as ChannelPatch);
      queryClient.invalidateQueries({ queryKey: ['author-channel', variables.channelId] });
      queryClient.invalidateQueries({ queryKey: ['channel-edit', variables.channelId] });
      queryClient.invalidateQueries({ queryKey: ['my-author-channel'] });
      queryClient.invalidateQueries({ queryKey: ['my-channel'] });
      queryClient.invalidateQueries({ queryKey: ['channel'] });
      queryClient.invalidateQueries({ queryKey: ['channels'] });
      queryClient.invalidateQueries({ queryKey: ['channel-analytics-raw', variables.channelId] });
      toast.success('Channel updated!');
    },
  });
};

export const useChannelRealtime = (_channelType: 'books' = 'books') => {
  useRealtimeScope(['global:books']);
};
