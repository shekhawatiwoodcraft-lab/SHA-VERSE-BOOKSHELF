export type HomeRouteDecision =
  | "loading"
  | "bookshelf"
  | "auth_with_error"
  | "auth_native"
  | "public_home";

export function hasOAuthErrorParams(search: string, hash: string): boolean {
  return (
    /(?:^|[?&])error(?:_description)?=/.test(search) ||
    /(?:^|[#&])error(?:_description)?=/.test(hash)
  );
}

export function resolveHomeRouteDecision({
  authLoading,
  isAuthenticated,
  isNativePlatform,
  search,
  hash,
}: {
  authLoading: boolean;
  isAuthenticated: boolean;
  isNativePlatform: boolean;
  search: string;
  hash: string;
}): HomeRouteDecision {
  if (authLoading) return "loading";
  if (isAuthenticated) return "bookshelf";
  if (hasOAuthErrorParams(search, hash)) return "auth_with_error";
  if (isNativePlatform) return "auth_native";
  return "public_home";
}
