/**
 * The admin dashboard's tab filters, in one place.
 *
 * Previously defined twice in spirit: once as the predicate functions in
 * `app/admin/page.tsx` (client-side, for what the tabs show), and nowhere
 * at all for the CSV export this file now also backs — which would have let
 * the two drift, so "the Paid tab" and "the Paid export" could quietly stop
 * agreeing on who is paid. One set of rules, used by both.
 */

export type Filter =
  | "action"
  | "waiting"
  | "examWaiting"
  | "panthexaSent"
  | "paid"
  | "pendingPayment"
  | "documentsApproved"
  | "active"
  | "cancelled"
  | "leads"
  | "all";

export const FILTERS: Filter[] = [
  "action", "waiting", "pendingPayment", "paid", "documentsApproved",
  "examWaiting", "panthexaSent", "active", "cancelled", "leads", "all",
];

export const FILTER_LABEL: Record<Filter, string> = {
  action: "Needs the office",
  waiting: "Waiting on candidate",
  pendingPayment: "Pending payment",
  paid: "Paid",
  documentsApproved: "Document approved",
  examWaiting: "Waiting for Exam",
  panthexaSent: "Panthexa link sent",
  active: "Active candidates",
  cancelled: "Cancelled / no-show",
  leads: "Prep-class leads",
  all: "Everyone",
};

export type FilterableBooking = {
  status: string;
  paymentStatus: string;
  documentStatus: string;
  registrationLinkSentAt: Date | string | null;
  prepInterestAt: Date | string | null;
  derived: { key: string; tone: "neutral" | "waiting" | "action" | "good" | "bad" };
};

export function isCancelledBooking(b: Pick<FilterableBooking, "status">): boolean {
  return b.status === "cancelled" || b.status === "no_show";
}
export function isLiveBooking(b: Pick<FilterableBooking, "status">): boolean {
  return !isCancelledBooking(b);
}
export function isWaitingForExam(b: FilterableBooking): boolean {
  return isLiveBooking(b) && (b.derived.key === "ready_to_admit" || b.derived.key === "admitted") && !b.registrationLinkSentAt;
}
export function hasPanthexaLinkSent(b: FilterableBooking): boolean {
  return isLiveBooking(b) && Boolean(b.registrationLinkSentAt);
}
export function isPaid(b: FilterableBooking): boolean {
  return isLiveBooking(b) && b.paymentStatus === "paid";
}
export function isPendingPayment(b: FilterableBooking): boolean {
  return isLiveBooking(b) && (b.paymentStatus === "unpaid" || b.paymentStatus === "pending_verification");
}
export function hasDocumentsApproved(b: FilterableBooking): boolean {
  return isLiveBooking(b) && b.documentStatus === "approved";
}

export function matchesFilter(b: FilterableBooking, filter: Filter): boolean {
  if (filter === "action") return isLiveBooking(b) && (b.derived.tone === "action" || b.paymentStatus === "refund_failed" || b.paymentStatus === "refund_pending");
  if (filter === "waiting") return isLiveBooking(b) && b.derived.tone === "waiting";
  if (filter === "examWaiting") return isWaitingForExam(b);
  if (filter === "panthexaSent") return hasPanthexaLinkSent(b);
  if (filter === "paid") return isPaid(b);
  if (filter === "pendingPayment") return isPendingPayment(b);
  if (filter === "documentsApproved") return hasDocumentsApproved(b);
  if (filter === "active") return isLiveBooking(b);
  if (filter === "cancelled") return isCancelledBooking(b);
  if (filter === "leads") return isLiveBooking(b) && Boolean(b.prepInterestAt);
  return true; // "all"
}

export function isFilter(value: unknown): value is Filter {
  return typeof value === "string" && (FILTERS as string[]).includes(value);
}
