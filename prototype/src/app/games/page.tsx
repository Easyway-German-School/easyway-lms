"use client";

/**
 * The Games tab.
 *
 * Turns you owe are at the top and nothing competes with them. Everything below
 * is browsing; that first block is the reason the tab exists, and burying it
 * under a grid of cards would trade the one mechanic that works for the
 * appearance of having more content.
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirmedSession as useSession } from "@/lib/useConfirmedSession";
import StudentShell from "@/components/StudentShell";
import ComingSoonLock from "@/components/ComingSoonLock";
import StoryTour from "@/components/StoryTour";
import Wortbau from "@/components/games/Wortbau";
import Wortsuche from "@/components/games/Wortsuche";
import type { WortbauRound, WortsuchePuzzle } from "@/lib/word-puzzles";
import { AlertIcon, ChainIcon, ClockIcon, GameControllerIcon, PlusIcon, SparklesIcon } from "@/components/icons";

type Waiting = {
  turnId: string;
  matchId: string;
  matchTitle: string;
  position: number;
  targetTurns: number;
  state: "pending" | "open";
  isMine: boolean;
  deadline: string;
  rule: string | null;
};

type Match = {
  id: string;
  title: string;
  prompt: string | null;
  status: string;
  targetTurns: number;
  turnCount: number;
  completedAt: string | null;
};

export default function GamesPage() {
  const { status } = useSession();
  const router = useRouter();

  /** games | coach. See components/AICoachPanel.tsx for why the two share a tab. */
  const [tab, setTab] = useState<"games" | "coach">("games");

  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [canStart, setCanStart] = useState(false);
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showStartForm, setShowStartForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newPrompt, setNewPrompt] = useState("");
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState("");

  /** The one-time "how a class story works" coach: null until checked. */
  const [storyTourSeen, setStoryTourSeen] = useState<boolean | null>(null);
  const [showStoryTour, setShowStoryTour] = useState(false);

  /** Solo word puzzles — Scrabble-style Wortbau + Wortsuche. Pre-built by the
   * server (never the raw deck) — see builder.ts next to that API route. */
  const [wortbauRounds, setWortbauRounds] = useState<WortbauRound[]>([]);
  const [wortsuchePuzzle, setWortsuchePuzzle] = useState<WortsuchePuzzle | null>(null);
  const [activePuzzle, setActivePuzzle] = useState<"wortbau" | "wortsuche" | null>(null);
  const [puzzleDone, setPuzzleDone] = useState<{ wortbau: boolean; wortsuche: boolean }>({
    wortbau: false,
    wortsuche: false,
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/student/story-tour", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setStoryTourSeen(Boolean(data.seen));
      } catch {
        // Leave it null — the coach just never fires this visit.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/student/word-puzzles", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (cancelled) return;
        setWortbauRounds(Array.isArray(data.wortbauRounds) ? data.wortbauRounds : []);
        setWortsuchePuzzle(data.wortsuchePuzzle ?? null);
        setPuzzleDone({
          wortbau: Boolean(data.completed?.wortbau),
          wortsuche: Boolean(data.completed?.wortsuche),
        });
      } catch {
        /* puzzles still play client-side with A1 fallback */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const recordPuzzle = useCallback(async (game: "wortbau" | "wortsuche", payload: Record<string, number>) => {
    setPuzzleDone((prev) => ({ ...prev, [game]: true }));
    try {
      await fetch("/api/student/word-puzzles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game, ...payload }),
      });
    } catch {
      /* local done stamp is enough for this visit */
    }
  }, []);

  /** Reveal the start form, and run the coach the first time ever. */
  const openStartForm = useCallback(() => {
    setShowStartForm(true);
    if (storyTourSeen === false) {
      setShowStoryTour(true);
      setStoryTourSeen(true); // optimistic — the tour stamps the server itself
    }
  }, [storyTourSeen]);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/games", { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load your games");
      const data = await res.json();
      setWaiting(data.waiting ?? []);
      setMatches(data.matches ?? []);
      setCanStart(Boolean(data.canStart));
      setSpaceId(data.spaceIds?.[0] ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") router.push("/auth/signin");
    if (status === "authenticated") void load();
  }, [status, router, load]);

  const startStory = useCallback(async () => {
    if (!spaceId || !newTitle.trim() || starting) return;
    setStarting(true);
    setStartError("");
    try {
      const res = await fetch("/api/games", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spaceId, title: newTitle.trim(), prompt: newPrompt.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Could not start that story");
      setShowStartForm(false);
      setNewTitle("");
      setNewPrompt("");
      router.push(`/games/${data.match.id}`);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : "Could not start that story");
    } finally {
      setStarting(false);
    }
  }, [spaceId, newTitle, newPrompt, starting, router]);

  const active = matches.filter((match) => match.status === "active");
  const finished = matches.filter((match) => match.status === "completed");

  return (
    <StudentShell>
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <header className="mb-6">
          <h1 className="flex items-center gap-3 text-2xl font-bold text-[var(--foreground)] sm:text-3xl">
            <ChainIcon className="h-7 w-7 text-[var(--accent)]" />
            AI Coach &amp; Games
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-[var(--muted)]">
            {tab === "games"
              ? "Word puzzles you can play alone, plus class stories you write together one sentence at a time."
              : "We're still building this one out."}
          </p>
        </header>

        <div className="mb-6 flex gap-2">
          <button
            type="button"
            onClick={() => setTab("games")}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${tab === "games" ? "bg-[var(--accent)] text-white shadow-[0_6px_18px_-6px_color-mix(in_srgb,var(--accent)_70%,transparent)]" : "bg-[var(--surface-alt)] text-[var(--muted)] hover:text-[var(--foreground)]"}`}
          >
            <ChainIcon className="h-4 w-4" /> Games
          </button>
          <button
            type="button"
            onClick={() => setTab("coach")}
            className={`flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${tab === "coach" ? "bg-[var(--accent)] text-white shadow-[0_6px_18px_-6px_color-mix(in_srgb,var(--accent)_70%,transparent)]" : "bg-[var(--surface-alt)] text-[var(--muted)] hover:text-[var(--foreground)]"}`}
          >
            <SparklesIcon className="h-4 w-4" /> AI Coach
          </button>
        </div>

        {tab === "coach" ? (
          <ComingSoonLock
            title="AI Coach"
            description="Pronunciation practice and a personalized study plan are on the way. Check back soon."
          />
        ) : (
        <>
        {error ? (
          <p className="mb-4 flex items-center gap-2 rounded-xl border border-[var(--danger)] bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]">
            <AlertIcon className="h-4 w-4" /> {error}
          </p>
        ) : null}

        {loading ? (
          <p className="text-sm text-[var(--muted)]">Loading…</p>
        ) : (
          <div className="space-y-8">
            <section className="overflow-hidden rounded-3xl border border-[var(--border)] bg-gradient-to-br from-[var(--accent-soft)] via-[var(--surface)] to-[var(--surface)] p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-[var(--accent)]">
                    Solo word puzzles
                  </p>
                  <h2 className="mt-1 text-lg font-bold text-[var(--foreground)]">Play German with tiles</h2>
                  <p className="mt-1 max-w-md text-sm text-[var(--muted)]">
                    Scrabble-style Wortbau and a word search — built from your level&apos;s vocab, no waiting for a partner.
                  </p>
                </div>
                <GameControllerIcon className="h-8 w-8 text-[var(--accent)]" />
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setActivePuzzle(activePuzzle === "wortbau" ? null : "wortbau")}
                  className={`rounded-2xl border px-4 py-3 text-left transition ${
                    activePuzzle === "wortbau"
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]/40"
                  }`}
                >
                  <p className="font-semibold text-[var(--foreground)]">Wortbau</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Build German nouns from letter tiles{puzzleDone.wortbau ? " · done today" : ""}.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setActivePuzzle(activePuzzle === "wortsuche" ? null : "wortsuche")}
                  className={`rounded-2xl border px-4 py-3 text-left transition ${
                    activePuzzle === "wortsuche"
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--accent)]/40"
                  }`}
                >
                  <p className="font-semibold text-[var(--foreground)]">Wortsuche</p>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    Find hidden words in a grid{puzzleDone.wortsuche ? " · done today" : ""}.
                  </p>
                </button>
              </div>

              {activePuzzle === "wortbau" && wortbauRounds.length > 0 ? (
                <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <Wortbau
                    rounds={wortbauRounds}
                    onComplete={(score) => void recordPuzzle("wortbau", { score })}
                  />
                </div>
              ) : null}
              {activePuzzle === "wortsuche" && wortsuchePuzzle ? (
                <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                  <Wortsuche
                    puzzle={wortsuchePuzzle}
                    onComplete={(found) => void recordPuzzle("wortsuche", { found })}
                  />
                </div>
              ) : null}
            </section>

            {waiting.length > 0 ? (
              <section>
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Waiting on you
                </h2>
                <div className="space-y-3">
                  {waiting.map((turn) => (
                    <button
                      key={turn.turnId}
                      type="button"
                      onClick={() => router.push(`/games/${turn.matchId}`)}
                      className="w-full rounded-2xl border-2 border-[var(--accent)] bg-[var(--accent-soft)] px-5 py-4 text-left transition hover:brightness-105"
                    >
                      <p className="text-base font-bold text-[var(--foreground)]">
                        {turn.isMine ? "Your turn" : "A turn is going spare"} —{" "}
                        {turn.matchTitle}
                      </p>
                      <p className="mt-1 text-sm text-[var(--muted)]">
                        Sentence {turn.position} of {turn.targetTurns}
                        {turn.rule ? ` · ${turn.rule}` : ""}
                      </p>
                      {/* Said plainly rather than as a countdown. A ticking clock
                          on a writing task makes people write worse German, and
                          nothing bad happens at the deadline anyway — the turn
                          just stops being exclusively theirs. */}
                      <p className="mt-2 text-xs text-[var(--muted)]">
                        {turn.isMine
                          ? "Yours for a day, then anyone in the class can take it."
                          : "Nobody took this one in time. First there writes it."}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Your class is writing
                </h2>
                {canStart && !showStartForm ? (
                  <button
                    type="button"
                    onClick={openStartForm}
                    className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-semibold text-[var(--foreground)] hover:border-[var(--border-strong)]"
                  >
                    <PlusIcon className="h-3.5 w-3.5" /> Start a story
                  </button>
                ) : null}
              </div>

              {showStartForm ? (
                <div className="mb-3 rounded-2xl border border-[var(--accent)] bg-[var(--accent-soft)] p-4">
                  <label className="block text-xs font-semibold text-[var(--foreground)]">
                    Title
                    <input
                      type="text"
                      value={newTitle}
                      onChange={(event) => setNewTitle(event.target.value)}
                      placeholder="Ein Tag am Meer"
                      maxLength={80}
                      className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  <label className="mt-3 block text-xs font-semibold text-[var(--foreground)]">
                    First line to build from (optional)
                    <input
                      type="text"
                      value={newPrompt}
                      onChange={(event) => setNewPrompt(event.target.value)}
                      placeholder="Es war einmal…"
                      maxLength={200}
                      className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)]"
                    />
                  </label>
                  {startError ? (
                    <p className="mt-2 text-xs text-[var(--danger)]">{startError}</p>
                  ) : null}
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startStory()}
                      disabled={!newTitle.trim() || starting}
                      className="rounded-lg bg-[var(--accent-strong)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      {starting ? "Starting…" : "Start"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowStartForm(false);
                        setStartError("");
                      }}
                      className="text-sm text-[var(--muted)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}

              {active.length === 0 ? (
                <div className="rounded-2xl cinematic-card p-6">
                  <p className="text-sm text-[var(--foreground)]">
                    Nothing on the go right now.
                  </p>
                  <p className="mt-2 text-sm text-[var(--muted)]">
                    {canStart
                      ? "Start one yourself, or wait for a tutor or classmate to."
                      : "Your tutor starts these. When one opens you will get a turn and a notification — you do not have to keep checking."}
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {active.map((match) => (
                    <StoryCard key={match.id} match={match} onOpen={() => router.push(`/games/${match.id}`)} />
                  ))}
                </div>
              )}
            </section>

            {finished.length > 0 ? (
              <section>
                <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[var(--muted)]">
                  Finished
                </h2>
                <div className="space-y-3">
                  {finished.map((match) => (
                    <StoryCard
                      key={match.id}
                      match={match}
                      onOpen={() => router.push(`/games/${match.id}`)}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        )}
        </>
        )}
      </div>

      {showStoryTour ? <StoryTour onDone={() => setShowStoryTour(false)} /> : null}
    </StudentShell>
  );
}

function StoryCard({ match, onOpen }: { match: Match; onOpen: () => void }) {
  const done = match.status === "completed";
  const written = Math.min(match.turnCount, match.targetTurns);
  const pct = Math.round((written / Math.max(1, match.targetTurns)) * 100);

  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4 text-left transition hover:border-[var(--border-strong)]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-[var(--foreground)]">
            {match.title}
          </p>
          {match.prompt ? (
            <p className="mt-0.5 line-clamp-2 text-sm text-[var(--muted)]">{match.prompt}</p>
          ) : null}
        </div>
        {done ? null : <ClockIcon className="mt-1 h-4 w-4 shrink-0 text-[var(--muted)]" />}
      </div>

      <div className="mt-3">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-alt)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-[var(--muted)]">
          {done
            ? `Finished — ${match.targetTurns} sentences`
            : `${written} of ${match.targetTurns} sentences`}
        </p>
      </div>
    </button>
  );
}
