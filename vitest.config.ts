import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    exclude: [
      "src/**/*.node.test.ts",
      "src/integrations/supabase/config.test.ts",
      "src/integrations/supabase/disconnectedClient.test.ts",
      "src/lib/ai/jwtVerify.test.ts",
      "src/lib/promotions/viewedStorage.test.ts",
      "src/lib/reader/auditFixes.test.ts",
      "src/modules/auth/lib/authHelpers.test.ts",
      "src/modules/bookshelf/lib/bookDeletion.test.ts",
      "src/modules/bookshelf/lib/bookMetadataHeuristics.test.ts",
      "src/modules/bookshelf/lib/libraryWorkspace.test.ts",
      "src/modules/bookshelf/lib/uploadAccess.test.ts",
    ],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});