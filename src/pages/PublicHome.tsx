import { Link, useLocation } from "react-router-dom";
import { ArrowRight, BookOpen, BookMarked, Headphones, ShieldCheck } from "lucide-react";
import { SEO } from "@/components/seo/SEO";
import { Button } from "@/components/ui/button";
import { APP_OWNER_EMAIL } from "@/modules/bookshelf/lib/uploadAccess";
import { READER_AUDIO_TRANSLATION_HIDDEN } from "@/lib/ai/featureFlags";

const CAPABILITIES = [
  {
    number: "01.",
    title: "Edge-to-Edge PDF & Reflowable EPUB Reader",
    description:
      "Read scanned or digital PDFs in full-screen Original PDF mode or switch to reflowable text with adjustable font scale, margins, and 30+ eye-comfort, sepia, and dark themes.",
  },
  {
    number: "02.",
    title: "Personal Library & Reading Progress Sync",
    description:
      "Organize uploaded books into custom shelves, save page bookmarks and highlights, and continue from your exact last read position across desktop web and Android.",
  },
  {
    number: "03.",
    title: READER_AUDIO_TRANSLATION_HIDDEN
      ? "Audiobook Narration & Translation (Under Construction)"
      : "Built-In Audiobook Narration & Translation",
    description: READER_AUDIO_TRANSLATION_HIDDEN
      ? "Currently under construction — upcoming text-to-speech narration controls and inline paragraph or chapter translation into your preferred reading language."
      : "Listen to supported books with text-to-speech narration controls and translate individual paragraphs or chapters into your preferred reading language.",
  },
  {
    number: "04.",
    title: "Author Channels & Full Account Ownership",
    description:
      "Publish digital books under your own author channel, manage reader access, or permanently delete your account and stored books at any time.",
  },
] as const;

export default function PublicHome() {
  const { pathname } = useLocation();

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <SEO
        title="SHA-VERSE: The Bookshelf — Read, Organize & Publish Ebooks"
        description="SHA-VERSE: The Bookshelf is a digital library and publishing platform for reading PDF and EPUB books, managing custom shelves, audiobook narration, and author channels."
        path={pathname === "/about" ? "/about" : "/"}
      />

      {/* Top Bar Contract: Brand wordmark — Nav links — 1 Primary CTA */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-foreground whitespace-nowrap shrink-0"
          >
            <img
              src="/icons/icon-512x512.png"
              alt="Sha-Verse: Bookshelf"
              className="w-8 h-8 rounded-md object-contain bg-white p-0.5 border border-border"
            />
            <span>Sha-Verse</span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-muted-foreground"
          >
            <a
              href="#features"
              className="hover:text-foreground transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="#data-use"
              className="hover:text-foreground transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0"
            >
              Google Sign-In
            </a>
            <Link
              to="/privacy"
              className="hover:text-foreground transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              className="hover:text-foreground transition-colors underline-offset-4 hover:underline whitespace-nowrap shrink-0"
            >
              Terms
            </Link>
          </nav>

          <div className="flex items-center shrink-0">
            <Button asChild size="sm" className="px-4 whitespace-nowrap shrink-0">
              <Link to="/auth">Sign In</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-6">
              <p className="text-xs font-medium tracking-wide text-muted-foreground">
                SHA-VERSE: The Bookshelf &middot; Web &amp; Android Library
              </p>
              <h1
                className="font-bold tracking-tight text-foreground text-balance leading-[1.12]"
                style={{ fontSize: "clamp(2.1rem, 3.8vw, 3.25rem)" }}
              >
                Your personal library for PDF and EPUB books.
              </h1>
              <p className="text-base sm:text-lg text-muted-foreground leading-relaxed max-w-2xl">
                {READER_AUDIO_TRANSLATION_HIDDEN ? (
                  <>
                    Sha-Verse: The Bookshelf helps readers and independent authors upload,
                    organize, and read PDF and EPUB books in one distraction-free library across
                    desktop browsers and mobile devices{" "}
                    <span className="text-foreground/80">
                      (Audiobook Narration &amp; Translation are currently under construction).
                    </span>
                  </>
                ) : (
                  <>
                    Sha-Verse: The Bookshelf helps readers and independent authors upload,
                    organize, read, translate, and listen to PDF and EPUB books in one
                    distraction-free library across desktop browsers and mobile devices.
                  </>
                )}
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <Button asChild size="lg" className="px-6 whitespace-nowrap shrink-0">
                  <Link to="/auth">
                    Sign In to Bookshelf
                    <ArrowRight className="w-4 h-4 ml-2" />
                  </Link>
                </Button>
                <Link
                  to="/privacy"
                  className="text-sm font-medium text-foreground underline underline-offset-4 hover:text-primary px-2 py-2 whitespace-nowrap shrink-0"
                >
                  Read Privacy Policy
                </Link>
              </div>
            </div>

            {/* Right Showcase Panel */}
            <div className="lg:col-span-5 flex">
              <div className="w-full rounded-xl border border-border bg-card p-6 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <p className="text-xs font-medium text-muted-foreground">
                    Built for Focused Reading
                  </p>
                  <div className="space-y-4 divide-y divide-border">
                    <div className="flex items-start gap-3.5 pt-1">
                      <BookOpen className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          Original PDF &amp; Adaptive Reflow
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          Automatic margin optimization for mobile screens plus crisp night, sepia,
                          and warm-paper reading themes.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3.5 pt-4">
                      <BookMarked className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          Bookmarks, Shelves &amp; Cloud Sync
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          Keep your shelves, reading progress, and saved notes synced to your account.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-3.5 pt-4">
                      <Headphones className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-semibold text-foreground">
                          Audiobook Narration &amp; Translation{" "}
                          {READER_AUDIO_TRANSLATION_HIDDEN && (
                            <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                              (Under Construction)
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                          {READER_AUDIO_TRANSLATION_HIDDEN
                            ? "Currently under construction — multi-language translation and audiobook playback are coming soon."
                            : "Read or listen seamlessly in multiple languages with inline passage tools."}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-border flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>Supports PDF &amp; EPUB</span>
                  <span aria-hidden="true">&middot;</span>
                  <span>Web &amp; Android App</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Capabilities */}
        <section id="features" className="border-t border-border bg-card/50">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
            <div className="max-w-2xl mb-10 space-y-2">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                What you can do with Sha-Verse: The Bookshelf
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                Designed for personal reading libraries, independent publishing, and long-form
                study sessions.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
              {CAPABILITIES.map((item) => (
                <div
                  key={item.number}
                  className="rounded-xl border border-border bg-background p-6 space-y-2.5"
                >
                  <p className="text-xs font-mono tabular-nums text-primary font-semibold">
                    {item.number}
                  </p>
                  <h3 className="text-base sm:text-lg font-semibold text-foreground">
                    {item.title}
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Google Sign-In & Privacy Transparency */}
        <section id="data-use" className="border-t border-border">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-14">
            <div className="rounded-xl border border-border bg-card p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="space-y-2 max-w-2xl">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                  <span>Transparent Google Sign-In &amp; Account Privacy</span>
                </div>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  When you sign in with Google on Sha-Verse: The Bookshelf, we only request basic
                  profile access (your name, email address, and profile avatar) to authenticate your
                  library and sync your books across sessions. We never access your Drive, Gmail, or
                  contacts, and you can delete your account and all uploaded data at any time.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <Button asChild variant="outline" size="sm" className="whitespace-nowrap">
                  <Link to="/privacy">Privacy Policy</Link>
                </Button>
                <Button asChild variant="outline" size="sm" className="whitespace-nowrap">
                  <Link to="/terms">Terms of Service</Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-border bg-background">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <span className="font-semibold text-foreground">SHA-VERSE: The Bookshelf</span>
            <span aria-hidden="true">&middot;</span>
            <a
              href={`mailto:${APP_OWNER_EMAIL}`}
              className="hover:text-foreground underline underline-offset-2"
            >
              {APP_OWNER_EMAIL}
            </a>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <Link to="/privacy" className="hover:text-foreground underline-offset-2 hover:underline">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:text-foreground underline-offset-2 hover:underline">
              Terms of Service
            </Link>
            <Link
              to="/delete-account"
              className="hover:text-foreground underline-offset-2 hover:underline"
            >
              Delete Account
            </Link>
            <Link to="/auth" className="hover:text-foreground underline-offset-2 hover:underline">
              Sign In
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
