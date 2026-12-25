"use client";

/**
 * One thing at a time.
 *
 * ---------------------------------------------------------------------------
 * THE PROBLEM THIS EXISTS TO FIX
 *
 * The student dashboard grew six independent interruptions, each of which was
 * written correctly on its own terms and each of which decided for itself when
 * to appear. On a first login after a payment, a student could meet: a payment
 * toast, the welcome tour, the level-advance celebration, the daily journey
 * moment and the level-poster reminder — all inside two seconds, stacked, with
 * whichever had the highest z-index on top. The one that won was decided by
 * fetch latency.
 *
 * Two of those interruptions are worth having. Five at once are worth nothing,
 * because a person who meets five modals learns, permanently and correctly,
 * that the first thing to do on this dashboard is close things without reading
 * them. That habit is not recoverable later, when the modal actually matters.
 *
 * ---------------------------------------------------------------------------
 * THE ORDER, AND WHY IT IS THAT ORDER
 *
 * Not by importance to the school. By what a person can actually receive, in
 * the order they can receive it:
 *
 *   100  CLOSURE.      "Your payment went through." An action someone just
 *                      took and has not yet been told the result of occupies
 *                      their whole attention. Nothing else lands until it is
 *                      answered, so it is answered first — and it is a toast,
 *                      not a modal, because closure does not need a decision.
 *
 *    90  ORIENTATION.  The welcome tour. Somebody who does not know where they
 *                      are cannot evaluate anything you show them. This is
 *                      also why it is the only interruption allowed to be
 *                      long: it is the one that makes the others legible.
 *
 *    80  IDENTITY.     "Why German?" Asked immediately after orientation and
 *                      before any request. A stated goal is the cheapest and
 *                      most durable commitment in the product, and everything
 *                      after it reads as personal rather than promotional.
 *                      Asking it before orientation makes it an interrogation;
 *                      asking it after a sales message makes it a sales
 *                      technique.
 *
 *    70  EARNED NEWS.  "Your level is complete." News about THEM, which beats
 *                      anything about us — but it must not preempt the tour,
 *                      because a celebration you cannot place is confusing
 *                      rather than pleasant.
 *
 *    50  MOTIVATION.   The daily journey moment. Recurring, so it can always
 *                      wait for a quieter day; that is precisely what makes it
 *                      safe to show every day.
 *
 *    30  DECORATION.   The level poster. Lovely. Never urgent.
 *
 *     —  COMMERCE goes LAST, always, and on this dashboard it is not in this
 *        queue at all: the tuition balance is a permanent inline band, not an
 *        interruption. Asking for money before acknowledging what somebody has
 *        already done is the single fastest way to teach them to dismiss you.
 *
 * ---------------------------------------------------------------------------
 * THE RULES
 *
 *   ONE AT A TIME. There is never a second overlay open behind the first.
 *
 *   A HANDOVER GAP. When one closes, the next waits ~600ms. Without the gap a
 *   modal closing and another opening in the same frame reads as a single
 *   modal changing its mind, and people tap the second one away with the
 *   muscle memory of the first. The gap is what makes two modals read as two
 *   deliberate things rather than a machine gun.
 *
 *   TWO MODALS A DAY, MAXIMUM. The third good idea does not get to be an
 *   interruption. This is the rule that actually holds the line — an ordering
 *   with no cap is still six modals, politely queued. The cap used to reset
 *   every time StudentShell remounted (every client navigation), which is why
 *   leaving the dashboard and coming back felt like a new pile of popups.
 *
 *   NOTHING IS LOST, IT IS DEFERRED. Whatever does not get shown goes to a
 *   small dock the student can open when they choose. That is what makes the
 *   cap honest instead of a silent drop, and it turns an interruption into an
 *   invitation, which is the whole trade.
 *
 *   DISMISSING IS AN ANSWER. Once released — or once it was on screen when
 *   they navigated away — a moment does not come back today, whether it was
 *   read or closed. Each moment still owns its own longer-term memory (a
 *   server stamp, a localStorage key) — this queue is about one day, not
 *   about whether a thing is due at all.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useLayoutEffect,
  type ReactNode,
} from "react";
/* eslint-disable react-hooks/exhaustive-deps -- the action callbacks are
   deliberately stable for the life of the provider; see the note on Actions. */

export type MomentId =
  | "payment-success"
  | "result-report"
  | "welcome-tour"
  | "christmas"
  | "goal"
  | "login-upgrade"
  | "hybrid-combo"
  | "cohort-check"
  | "level-advance"
  | "next-level"
  | "office-reply"
  | "class-schedule-changed"
  | "lesson-complete"
  | "exam-campaign"
  | "assignments-open"
  | "notifications"
  | "notifications-travel"
  | "daily-briefing"
  | "month-dump"
  | "journey"
  | "poster"
  | "game-turn"
  | "word-puzzle-intro"
  | "profile-details"
  | "live-feedback"
  | "fee-reminder"
  | "install-offline-notes"
  | "new-look";

type Kind = "toast" | "modal";

export type Definition = {
  priority: number;
  kind: Kind;
  /** What the dock calls it if this one gets deferred. */
  dockLabel: string;
  dockBlurb: string;
};

export const MOMENTS: Record<MomentId, Definition> = {
  "payment-success": {
    priority: 100,
    kind: "toast",
    dockLabel: "Payment confirmed",
    dockBlurb: "Your last payment went through.",
  },
  "welcome-tour": {
    priority: 90,
    kind: "modal",
    dockLabel: "Show me around",
    dockBlurb: "The forty-second walk through your portal.",
  },
  /**
   * Becca's Merry Christmas, once a year. Above everything but a payment
   * result and the first-visit tour: a greeting that waits behind chores
   * until the 27th is not a greeting. See christmas/ChristmasMoment.tsx.
   */
  christmas: {
    priority: 85,
    kind: "modal",
    dockLabel: "Merry Christmas",
    dockBlurb: "Becca has a present for you.",
  },
  goal: {
    priority: 80,
    kind: "modal",
    dockLabel: "Why German?",
    dockBlurb: "One question, and your map redraws around the answer.",
  },
  /**
   * "Your result is ready." The tutor or office just sent this student's result
   * report. The biggest earned news there is, so it sits just under the goal
   * question and above level completion. See ResultReportMoment.
   */
  "result-report": {
    priority: 76,
    kind: "modal",
    dockLabel: "Your result is ready",
    dockBlurb: "Open your report and download the PDF.",
  },
  /**
   * "Let's set up your real login." A placeholder-login student (office-added
   * from a form, or a phone-number login) swaps it for an email and password
   * of their own. Below the goal question and the tour on purpose — this is
   * upkeep, not orientation — but above a level completing, because an
   * account that is still the office's temporary one is the more pressing
   * thing. See the module comment on LoginUpgradeMoment.tsx.
   */
  "login-upgrade": {
    priority: 74,
    kind: "modal",
    dockLabel: "Set up your login",
    dockBlurb: "Swap your temporary login for an email and password you'll remember.",
  },
  /**
   * "Pick your hybrid sittings." Existing hybrid students predate the combo
   * picker (lib/hybrid-combo.ts) — they were on a single vague "hybrid" mode
   * with no concrete online sitting, which is the same gap that let one
   * tutor's coverage silently absorb every online/hybrid student at their
   * level. Due whenever a hybrid student has no `hybridOnlineSlot` on file.
   * Above cohort-check: this decides which two tutors they actually have,
   * not just which batch they're in.
   */
  "hybrid-combo": {
    priority: 73,
    kind: "modal",
    dockLabel: "Pick your class times",
    dockBlurb: "Tell us your campus and online sittings so we can pair you with both tutors.",
  },
  /**
   * "Which one are you?" — two taps, no typing, for the account the cohort
   * classifier cannot confidently place (new vs already mid-course) during
   * the manual onboarding push. Below login-upgrade (that one's an account
   * a student cannot otherwise fully use) but above level-advance: getting
   * placed in the right batch decides whether the whole dashboard — the
   * timetable, the journey clock — makes sense at all.
   */
  "cohort-check": {
    priority: 72,
    kind: "modal",
    dockLabel: "Quick check",
    dockBlurb: "Tell us if you're new or already in class, so your dashboard matches.",
  },
  /**
   * Becca, personally: "your A1 is done, here is what you did and your A2
   * plan." The same earned-news slot as level-advance, ranked just above it —
   * it replaces that modal for anyone in the next-level audience, and it is the
   * reason a graduate on a locked portal still gets spoken to. Never above
   * orientation or the goal question (see the order note at the top).
   */
  "next-level": {
    priority: 74,
    kind: "modal",
    dockLabel: "Your next level",
    dockBlurb: "What you achieved, and your plan for what comes next.",
  },
  "level-advance": {
    priority: 70,
    kind: "modal",
    dockLabel: "Your level is complete",
    dockBlurb: "What you finished, and what comes next.",
  },
  /**
   * "The office replied to something you asked." News the student explicitly
   * asked for and was told to expect here — an enquiry from the marketing
   * pages, a payment question — so it outranks a single finished lesson and
   * the notification ask. Below a finished LEVEL, which is the bigger thing
   * about them, and well below orientation: if the two-modal cap spends its
   * turns elsewhere this drops to the dock, and the bell and the Help badge
   * still carry it.
   */
  "office-reply": {
    priority: 68,
    kind: "modal",
    dockLabel: "The office replied",
    dockBlurb: "Your question has an answer waiting.",
  },
  /**
   * "Your class time changed." The office switched a sitting off and this
   * student was moved to another one. Logistics they have to know before the
   * next class, so it sits just below the office reply and above a single
   * finished lesson — but still well below orientation, and it drops to the
   * dock (where the bell still carries it) if the two-modal cap is spent.
   */
  "class-schedule-changed": {
    priority: 66,
    kind: "modal",
    dockLabel: "Your class time changed",
    dockBlurb: "Your session moved — here is where to now.",
  },
  /**
   * "Turn on notifications so your Travel Package updates reach you."
   *
   * Raised only right after a reply to a marketing-page enquiry (see
   * TravelPackageNotifyNudge). Sits just under "office-reply" so the answer
   * they asked for is read first and this follows as its consequence, and
   * above the generic "notifications" ask because the reason here is concrete
   * and time-boxed — a document, a payment step, a deadline — rather than the
   * standing "hear about class" one. Same snooze / ask-cap memory as the
   * generic invite, so "don't ask again" anywhere silences both.
   */
  "notifications-travel": {
    priority: 66,
    kind: "modal",
    dockLabel: "Turn on updates",
    dockBlurb: "So your Travel Package news reaches you in time.",
  },
  /**
   * A single lesson finished, not a whole level — smaller news, so it sits
   * below level-advance. Still above the notification ask and the journey
   * moment: this is earned, happened just now, and is why the student is
   * still on the page.
   */
  "lesson-complete": {
    priority: 65,
    kind: "modal",
    dockLabel: "Nice work",
    dockBlurb: "You finished something — come see.",
  },
  /**
   * "The ÖSD exam is now in Lagos — register before it closes." A time-boxed
   * campaign with a hard external deadline, shown once a calendar day while it
   * runs, to every student who has not marked themselves registered. It sits
   * below a finished lesson / level and the office reply — news about THEM
   * always wins — but above the standing notification ask and Becca's daily
   * hello, so on an ordinary day it takes the first slot and only docks behind
   * genuine earned-news. Counts against the two-modal cap like any other modal;
   * the bell, the pinned banner and the 3×/week reminder carry it when it docks.
   */
  "exam-campaign": {
    priority: 63,
    kind: "modal",
    dockLabel: "Register for the ÖSD exam",
    dockBlurb: "Dates, fees and the free prep class — before registration closes.",
  },
  /**
   * "You can submit assignments now." Fires once ever, the first time a
   * student's portal is unlocked AND there is work sitting unsubmitted — see
   * src/lib/assignment-availability-nudge.ts for the server side. Below the
   * exam campaign (that one has a hard external deadline; this doesn't) but
   * still above the standing notification ask because it is news about a
   * capability the student did not know they had.
   */
  "assignments-open": {
    priority: 62,
    kind: "modal",
    dockLabel: "Assignments are open",
    dockBlurb: "You can submit your homework now — see what's waiting.",
  },
  /**
   * Asking for notification permission, and where it sits.
   *
   * BELOW the tour and the goal question on purpose. A permission prompt is a
   * request; the tour and the map are gifts. Asking before giving is how an
   * app trains someone to say no on reflex, and the browser only lets you ask
   * once — a refusal is close to permanent and cannot be re-prompted.
   *
   * ABOVE the journey and poster because those two are pleasant rather than
   * load-bearing, and this one decides whether the student ever hears about
   * the next class at all.
   *
   * In practice the two-modal cap means a brand new student sees the tour and
   * the goal question on day one, and this waits in the dock until day two —
   * by which point they have used the thing and the ask makes sense. That is
   * the intended sequence, not an accident of the cap.
   */
  notifications: {
    priority: 60,
    kind: "modal",
    dockLabel: "Turn on reminders",
    dockBlurb: "So you hear about class and new material without opening the app.",
  },
  /**
   * Becca's daily hello — streak, XP, and today's missions, once per day on
   * the first login. Sits just above the journey moment: both are recurring
   * motivation, but this is the one framed as "here is your day", so it wins
   * the first slot on a quiet morning and the journey moment follows or docks.
   * Never load-bearing — a missed day costs nothing but a nudge.
   */
  /**
   * "How was your last class?" — found a class the student left without rating.
   * News about something they just did, so it outranks the daily habit
   * moments, but it is a favour we are asking, so it never preempts earned news
   * or anything that needs a decision. See components/moment/LiveFeedbackMoment.
   */
  /**
   * "Your seat is waiting." Commerce goes LAST, always — see the module note at
   * the top. Below Becca's hello, the journey and the poster, and only ever
   * shown once a day to a student who is locked out for money; if the two-modal
   * cap is already spent it waits in the dock. Not offered to a student whose
   * portal is open — the daily briefing carries their balance. See
   * components/moment/FeeReminderMoment.tsx; the office can switch it off.
   */
  "fee-reminder": {
    priority: 20,
    kind: "modal",
    dockLabel: "Your tuition",
    dockBlurb: "What it takes to open your classes.",
  },
  "live-feedback": {
    priority: 56,
    kind: "modal",
    dockLabel: "Rate your class",
    dockBlurb: "Two taps: how was your last live class, and what should we improve?",
  },
  "daily-briefing": {
    priority: 52,
    kind: "modal",
    dockLabel: "Your day with Becca",
    dockBlurb: "Your streak, your XP and today's three missions.",
  },
  /**
   * Becca's month-end dump — what you did this calendar month, where you are
   * on the Germany road, and what she suggests next. Soft: View now or
   * Remind me later (snooze + dock). Fires only in the last ~5 days of the
   * month; below the daily hello so an ordinary morning still opens with
   * today's missions first.
   */
  "month-dump": {
    priority: 51,
    kind: "modal",
    dockLabel: "Your month with Becca",
    dockBlurb: "What you did this month, and where your Germany road stands.",
  },
  journey: {
    priority: 50,
    kind: "modal",
    dockLabel: "Today on your road",
    dockBlurb: "Where you are on the way to Germany.",
  },
  poster: {
    priority: 30,
    kind: "modal",
    dockLabel: "Your level map",
    dockBlurb: "The printed journey map for your level.",
  },
  /**
   * "Someone needs a sentence from you." Below the journey moment because it
   * is peer-driven rather than about the student's own progress, and above
   * the poster because a person is actually waiting, not just a picture.
   * `modal` rather than `toast`: unlike a payment confirmation this asks for
   * a decision (play now or later), so it counts against the visit's cap and
   * survives being deferred to the dock instead of vanishing on a timer.
   */
  "game-turn": {
    priority: 40,
    kind: "modal",
    dockLabel: "Your turn is waiting",
    dockBlurb: "Your class is writing a story and it's your turn to add a line.",
  },
  /**
   * Becca introduces Wortbau / Wortsuche. Soft, once; docks if the two-modal
   * cap is spent. Below owed game turns (a classmate is waiting) and above
   * profile chores.
   */
  "word-puzzle-intro": {
    priority: 39,
    kind: "modal",
    dockLabel: "New word puzzles",
    dockBlurb: "Becca built German Wortbau and Wortsuche for your level.",
  },
  /**
   * "Becca needs a few sign-up details." Only ever due for a student the
   * office onboarded by hand, whose admission record still has gaps. It is a
   * chore we are asking of them, not news or a gift, and it is entirely
   * optional — the /profile card and a weekly nudge carry it regardless — so
   * it sits low and the two-modal cap will usually send it to the dock. Above
   * the poster and the install advert because it is at least a real request
   * with an answer the school needs; below the game turn because a classmate
   * is actually waiting on that one.
   */
  "profile-details": {
    priority: 38,
    kind: "modal",
    dockLabel: "Finish your profile",
    dockBlurb: "A few sign-up details the office didn't get to ask you.",
  },
  /**
   * "Install the app to keep your notes offline." A soft upsell shown only to
   * physical students, who get no video downloads but can still pocket their
   * notes. Priority below the poster: it is the least urgent thing on the
   * dashboard, an advert for a convenience, and the two-modal cap should
   * almost always push it to the dock rather than in front of anyone.
   */
  /**
   * Becca on the new student look — "we gave the app a fresh look", or, for
   * everyone else, "want to try it?".
   *
   * A TOAST, NOT A MODAL, ON PURPOSE. This is news, not a decision the student
   * must make, and the one thing the queue exists to prevent is a pile of
   * dialogs standing between a student and the welcome tour. A toast does not
   * dim the page, does not block a tap, never counts against MAX_MODALS, and
   * dismisses itself. It is ranked LOW so every real modal — the tour, the
   * payment, the level — has its turn first; Becca speaks only once the screen
   * is quiet. Once per student, ever. See components/moment/NewLookMoment.tsx
   * and the test in lib/moment-queue.test.ts that pins this down.
   */
  "new-look": {
    priority: 35,
    kind: "toast",
    dockLabel: "See the new look",
    dockBlurb: "Becca has something to show you — a fresher way around the app.",
  },
  "install-offline-notes": {
    priority: 25,
    kind: "modal",
    dockLabel: "Notes in your pocket",
    dockBlurb: "Install the app to read your class notes with no signal.",
  },
};

/** Modals per calendar day. The third good idea waits in the dock. */
const MAX_MODALS = 2;

/**
 * StudentShell remounts on every client navigation, and the provider lives
 * inside it. An in-memory visit was therefore a page, not a sitting — leave
 * the dashboard, come back, another popup. The day is stored so the cap and
 * the "already shown" list survive that remount, and reset tomorrow morning.
 */
export const MOMENT_VISIT_KEY = "easyway-moment-visit";

export function momentVisitDay(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseMomentVisit(
  raw: unknown,
  today = momentVisitDay(),
): { done: MomentId[]; modalsShown: number } {
  if (!raw || typeof raw !== "object") return { done: [], modalsShown: 0 };
  const value = raw as Record<string, unknown>;
  if (value.day !== today) return { done: [], modalsShown: 0 };
  const known = Object.keys(MOMENTS);
  const done = Array.isArray(value.done)
    ? value.done.filter((id): id is MomentId => typeof id === "string" && known.includes(id))
    : [];
  const modalsShown =
    typeof value.modalsShown === "number" && Number.isFinite(value.modalsShown)
      ? Math.max(0, Math.min(99, Math.round(value.modalsShown)))
      : 0;
  return { done, modalsShown };
}

function readVisit(): { done: Set<MomentId>; modalsShown: number } {
  if (typeof window === "undefined") return { done: new Set(), modalsShown: 0 };
  try {
    const parsed = parseMomentVisit(JSON.parse(window.localStorage.getItem(MOMENT_VISIT_KEY) ?? "null"));
    return { done: new Set(parsed.done), modalsShown: parsed.modalsShown };
  } catch {
    return { done: new Set(), modalsShown: 0 };
  }
}

function writeVisit(done: Set<MomentId>, modalsShown: number, active?: MomentId | null) {
  if (typeof window === "undefined") return;
  try {
    const ids = new Set(done);
    if (active) ids.add(active);
    window.localStorage.setItem(
      MOMENT_VISIT_KEY,
      JSON.stringify({ day: momentVisitDay(), done: [...ids], modalsShown }),
    );
  } catch {
    /* Private mode or a full disk: the day-cap is optional. */
  }
}

/** The pause between one moment closing and the next opening. */
const HANDOVER_MS = 620;

/**
 * THE OPENING BELL — the quiet fix that makes the ordering real.
 *
 * Every moment learns it is due from its own fetch, and those land in whatever
 * order the network feels like. Granting the first turn to the first claim
 * means the priority table describes nothing at all: on the very first test of
 * this queue the goal question (80) opened ahead of the welcome tour (90),
 * purely because `/api/student/journey` came back before
 * `/api/student/onboarding`.
 *
 * So nobody gets a turn until the claims have stopped arriving for a beat. The
 * window RESTARTS on each new claim, up to a hard ceiling — a slow connection
 * where four requests trickle in over two seconds still gets them ranked,
 * while a broken endpoint that never answers cannot hold the whole queue shut.
 */
const SETTLE_MS = 450;
const SETTLE_CEILING_MS = 2600;

/**
 * Fired by anything that must own the screen outright — an incoming live
 * class, the paid-but-no-photo guide, a tutorial walkthrough mid-navigation.
 * `detail.active` true silences the queue on `detail.source`'s behalf; false
 * hands its share back. `source` matters because more than one of these can
 * be true at once (the tour can be running while a live class rings) — a
 * plain last-write-wins boolean let whichever one's effect happened to fire
 * last clear a preempt the other still needed, which is exactly how the
 * photo-upload guide ended up sharing the screen with the cohort-check
 * popup instead of blocking it. An event rather than a context method so a
 * component rendered ALONGSIDE the provider (not inside it) can still say so.
 */
export const MOMENT_PREEMPT_EVENT = "easyway:moment-preempt";

export function setMomentPreempted(source: string, active: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(MOMENT_PREEMPT_EVENT, { detail: { active, source } }));
}

/* -------------------------------------------------------------------------- */
/* The director                                                               */
/* -------------------------------------------------------------------------- */

/**
 * TWO CONTEXTS, NOT ONE, and the split is load-bearing.
 *
 * `Actions` never changes identity for the life of the provider; `State`
 * changes on every grant and release. Handing components a single object
 * containing both means every `close` callback they build is rebuilt whenever
 * anything in the queue moves — which silently restarted the payment toast's
 * five-second dismissal timer on each change, so a toast could sit on screen
 * indefinitely and hold the next moment behind it.
 */
type Actions = {
  /** "I am due." Called when a component learns it has something to show. */
  claim: (id: MomentId) => void;
  /** "I am no longer due." Withdraws a claim without counting as shown. */
  withdraw: (id: MomentId) => void;
  /** "I am finished." Counts against the cap and starts the handover. */
  release: (id: MomentId) => void;
  /** Open a deferred moment on demand. Never counts against the cap. */
  summon: (id: MomentId) => void;
};

type State = {
  active: MomentId | null;
  /** Everything that was due and did not get a turn. */
  deferred: Array<{ id: MomentId } & Definition>;
  /** See MOMENT_PREEMPT_EVENT. True while something outside the queue owns the screen. */
  preempted: boolean;
};

const ActionsContext = createContext<Actions | null>(null);
const StateContext = createContext<State>({ active: null, deferred: [], preempted: false });

export function MomentQueueProvider({ children }: { children: ReactNode }) {
  const [claimed, setClaimed] = useState<Set<MomentId>>(() => new Set());
  const [done, setDone] = useState<Set<MomentId>>(() => readVisit().done);
  const [active, setActive] = useState<MomentId | null>(null);
  const [modalsShown, setModalsShown] = useState(() => readVisit().modalsShown);
  const [holding, setHolding] = useState(false);
  /** A moment the student asked for. Ignores the cap and jumps the queue. */
  const [summoned, setSummoned] = useState<MomentId | null>(null);

  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  // Remember the day across StudentShell remounts. Writing `active` into the
  // stored done list is what stops a popup they already saw from coming back
  // when they leave the dashboard and return — release may never have fired.
  useEffect(() => {
    writeVisit(done, modalsShown, active);
  }, [done, modalsShown, active]);

  /** Bumped by every new claim; restarts the settle window. */
  const [claimTick, setClaimTick] = useState(0);
  const [settled, setSettled] = useState(false);

  const claim = useCallback((id: MomentId) => {
    setClaimed((current) => {
      if (current.has(id)) return current;
      setClaimTick((tick) => tick + 1);
      return new Set(current).add(id);
    });
  }, []);

  // Restarts on every claim — see SETTLE_MS.
  useEffect(() => {
    setSettled(false);
    const timer = window.setTimeout(() => setSettled(true), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [claimTick]);

  // …but never waits forever. An endpoint that hangs must not hold the queue
  // shut for the moments that did answer.
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), SETTLE_CEILING_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const withdraw = useCallback((id: MomentId) => {
    setClaimed((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setActive((current) => (current === id ? null : current));
  }, []);

  /**
   * Read outside the updater.
   *
   * `release` used to decide whether it owned the turn from INSIDE
   * `setActive(current => …)`, and start the handover timer in there too.
   * State updaters must be pure — React calls them twice in development and
   * may call them during another component's render — so the handover fired
   * twice and the turn counter could move without a turn having happened.
   */
  const activeRef = useRef<MomentId | null>(null);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const release = useCallback((id: MomentId) => {
    setDone((current) => (current.has(id) ? current : new Set(current).add(id)));
    setSummoned((current) => (current === id ? null : current));

    if (activeRef.current !== id) return;
    activeRef.current = null;
    setActive(null);

    // Only a turn that actually happened counts against the cap, and only a
    // modal — a toast asks for no decision and does not spend the student's
    // patience the way a modal does.
    if (MOMENTS[id].kind === "modal") setModalsShown((shown) => shown + 1);

    setHolding(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setHolding(false), HANDOVER_MS);
  }, []);

  const summon = useCallback((id: MomentId) => {
    // Summoning re-opens something already dismissed, so its "done" mark has
    // to be lifted or the selector will skip it forever.
    setDone((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setSummoned(id);
  }, []);

  /**
   * A RINGING CLASS OUTRANKS THE WHOLE TABLE, and it is not in the table.
   *
   * Everything the queue orders is something that can wait — a tour, a
   * celebration, a poster. An incoming live class cannot: it is happening now,
   * it stops happening, and it is the one interruption where being ten minutes
   * late is the same as never seeing it. Giving it priority 200 would still be
   * wrong, because the cap, the settle window and the handover gap are all
   * built for things that keep. So it sits outside the queue entirely and
   * simply tells the queue to stand down while it is on screen.
   *
   * Not `holding`: holding is the handover gap and expires on a timer. This one
   * clears only when the call does.
   *
   * A SET, NOT A BOOLEAN, because more than one preemptor can be up at once.
   * Each keeps its own seat by `source`; the queue stays preempted as long as
   * the set isn't empty, so one preemptor clearing its own flag can never
   * cancel another's.
   */
  const [preemptedBy, setPreemptedBy] = useState<Set<string>>(() => new Set());
  useLayoutEffect(() => {
    const onPreempt = (event: Event) => {
      const detail = (event as CustomEvent<{ active?: boolean; source?: string }>).detail;
      const source = detail?.source ?? "unknown";
      const wantsActive = Boolean(detail?.active);
      setPreemptedBy((current) => {
        if (current.has(source) === wantsActive) return current;
        const next = new Set(current);
        if (wantsActive) next.add(source);
        else next.delete(source);
        return next;
      });
    };
    window.addEventListener(MOMENT_PREEMPT_EVENT, onPreempt);
    return () => window.removeEventListener(MOMENT_PREEMPT_EVENT, onPreempt);
  }, []);
  const preempted = preemptedBy.size > 0;

  /** Whose turn it is. */
  useEffect(() => {
    if (active || holding || preempted) return;
    // Nothing is granted until the claims have stopped arriving — otherwise
    // the priority table ranks nothing but fetch latency.
    if (!settled) return;

    const waiting = [...claimed]
      .filter((id) => !done.has(id))
      .sort((a, b) => MOMENTS[b].priority - MOMENTS[a].priority);

    if (summoned && waiting.includes(summoned)) {
      setActive(summoned);
      return;
    }

    const next = waiting[0];
    if (!next) return;

    // Toasts are free. They do not block, they do not ask anything, and they
    // are the answer to something the student did — holding one back behind a
    // cap designed for interruptions would be applying the rule to the one
    // case it was not written for.
    if (MOMENTS[next].kind === "toast" || modalsShown < MAX_MODALS) {
      setActive(next);
    }
  }, [active, holding, preempted, settled, claimed, done, modalsShown, summoned]);

  const deferred = useMemo(
    () =>
      [...claimed]
        .filter((id) => !done.has(id) && id !== active)
        .sort((a, b) => MOMENTS[b].priority - MOMENTS[a].priority)
        .map((id) => ({ id, ...MOMENTS[id] })),
    [claimed, done, active],
  );

  // Stable for the life of the provider — see the note on Actions.
  const actions = useMemo<Actions>(
    () => ({ claim, withdraw, release, summon }),
    [claim, withdraw, release, summon],
  );
  const state = useMemo<State>(() => ({ active, deferred, preempted }), [active, deferred, preempted]);

  return (
    <ActionsContext.Provider value={actions}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </ActionsContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* The hook every interruption uses                                           */
/* -------------------------------------------------------------------------- */

/**
 * Ask for a turn.
 *
 * `due` is the component's own answer to "do I have anything to show?" — it
 * keeps every existing rule about when a thing is due (the server stamp on the
 * journey moment, the per-level localStorage key on the poster) exactly where
 * it already lives. This hook only decides WHEN, among the others, and never
 * WHETHER.
 *
 * Outside a provider it returns `open: due` and a no-op release, so a
 * component that ends up on a page without the provider still works on its own
 * terms rather than silently never showing. An interruption that vanishes
 * because of missing plumbing is worse than one that is badly timed.
 */
export function useMoment(id: MomentId, due: boolean): { open: boolean; close: () => void } {
  const actions = useContext(ActionsContext);
  const { active, preempted } = useContext(StateContext);

  useEffect(() => {
    if (!actions) return;
    if (due) actions.claim(id);
    else actions.withdraw(id);
  }, [actions, id, due]);

  /**
   * A claim never outlives its claimant.
   *
   * Separate from the effect above so it fires on UNMOUNT only — folding it
   * into that one would withdraw and re-claim on every change of `due`,
   * churning the settle window. Without it, a component that goes away while
   * holding a turn (the payment toast lives inside a branch of the dashboard
   * that swaps out when loading finishes) leaves a claim nothing will ever
   * render or release, and everything behind it waits forever.
   */
  useEffect(() => () => actions?.withdraw(id), [actions, id]);

  const close = useCallback(() => {
    actions?.release(id);
  }, [actions, id]);

  if (!actions) return { open: due, close: () => {} };
  // A moment already granted its turn still yields the screen the instant a
  // preemptor shows up — that turn was already spent, so this hides rather
  // than releases: nothing is lost, it just waits for the preemptor to clear
  // and reappears where it left off (the same reason a claim survives here
  // instead of ping-ponging withdraw/claim). Without this a moment that was
  // already on screen when PhotoUnlockGuide or a tutorial step preempted kept
  // rendering underneath it — the exact stacking this queue exists to stop.
  return { open: due && active === id && !preempted, close };
}

/** For the dock, and for anything that needs to hand over to a named moment. */
export function useMomentQueue(): (Actions & State) | null {
  const actions = useContext(ActionsContext);
  const state = useContext(StateContext);
  return actions ? { ...actions, ...state } : null;
}
