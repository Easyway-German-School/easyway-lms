import { describe, it, expect } from "vitest";
import { matchesFilter, type Filter, type FilterableBooking, FILTERS } from "./candidate-filters";

function booking(overrides: Partial<FilterableBooking> = {}): FilterableBooking {
  return {
    status: "confirmed",
    paymentStatus: "paid",
    documentStatus: "approved",
    registrationLinkSentAt: null,
    prepInterestAt: null,
    derived: { key: "admitted", tone: "good" },
    ...overrides,
  };
}

function matching(b: FilterableBooking): Filter[] {
  return FILTERS.filter((f) => matchesFilter(b, f));
}

describe("matchesFilter", () => {
  it("a cancelled booking only ever shows under cancelled, active=false, and everyone", () => {
    const b = booking({ status: "cancelled", paymentStatus: "paid", documentStatus: "approved" });
    expect(matching(b)).toEqual(["cancelled", "all"]);
  });

  it("a no_show booking counts the same as cancelled", () => {
    const b = booking({ status: "no_show" });
    expect(matchesFilter(b, "cancelled")).toBe(true);
    expect(matchesFilter(b, "active")).toBe(false);
  });

  it("a live unpaid booking is pendingPayment and active, never paid", () => {
    const b = booking({ status: "booked", paymentStatus: "unpaid" });
    expect(matchesFilter(b, "pendingPayment")).toBe(true);
    expect(matchesFilter(b, "paid")).toBe(false);
    expect(matchesFilter(b, "active")).toBe(true);
    expect(matchesFilter(b, "cancelled")).toBe(false);
  });

  it("pending_verification counts as pendingPayment, not paid", () => {
    const b = booking({ paymentStatus: "pending_verification" });
    expect(matchesFilter(b, "pendingPayment")).toBe(true);
    expect(matchesFilter(b, "paid")).toBe(false);
  });

  it("a cancelled booking is never pendingPayment even if its paymentStatus looks unpaid", () => {
    const b = booking({ status: "cancelled", paymentStatus: "unpaid" });
    expect(matchesFilter(b, "pendingPayment")).toBe(false);
    expect(matchesFilter(b, "paid")).toBe(false);
  });

  it("a live paid booking is paid and active, never pendingPayment", () => {
    const b = booking({ status: "confirmed", paymentStatus: "paid" });
    expect(matchesFilter(b, "paid")).toBe(true);
    expect(matchesFilter(b, "pendingPayment")).toBe(false);
    expect(matchesFilter(b, "active")).toBe(true);
  });

  it("documentsApproved requires both a live booking and an approved document", () => {
    expect(matchesFilter(booking({ documentStatus: "approved" }), "documentsApproved")).toBe(true);
    expect(matchesFilter(booking({ documentStatus: "pending" }), "documentsApproved")).toBe(false);
    expect(matchesFilter(booking({ status: "cancelled", documentStatus: "approved" }), "documentsApproved")).toBe(false);
  });

  it("panthexaSent requires a live booking with a sent timestamp", () => {
    const sent = booking({ registrationLinkSentAt: new Date("2026-01-01") });
    expect(matchesFilter(sent, "panthexaSent")).toBe(true);
    expect(matchesFilter(booking({ registrationLinkSentAt: null }), "panthexaSent")).toBe(false);
    expect(matchesFilter({ ...sent, status: "cancelled" }, "panthexaSent")).toBe(false);
  });

  it("examWaiting fires only once ready/admitted and the link hasn't gone out yet", () => {
    const readyNoLink = booking({ derived: { key: "ready_to_admit", tone: "action" }, registrationLinkSentAt: null });
    expect(matchesFilter(readyNoLink, "examWaiting")).toBe(true);
    expect(matchesFilter({ ...readyNoLink, registrationLinkSentAt: new Date() }, "examWaiting")).toBe(false);
    expect(matchesFilter(booking({ derived: { key: "payment_pending", tone: "action" } }), "examWaiting")).toBe(false);
  });

  it("action tab also catches a refund_failed/refund_pending booking regardless of tone", () => {
    const b = booking({ derived: { key: "admitted", tone: "good" }, paymentStatus: "refund_failed" });
    expect(matchesFilter(b, "action")).toBe(true);
  });

  it("leads requires a live booking with a prep-interest timestamp", () => {
    const b = booking({ prepInterestAt: new Date("2026-02-02") });
    expect(matchesFilter(b, "leads")).toBe(true);
    expect(matchesFilter({ ...b, status: "no_show" }, "leads")).toBe(false);
  });

  it("'all' matches literally everyone, cancelled included", () => {
    expect(matchesFilter(booking({ status: "cancelled" }), "all")).toBe(true);
    expect(matchesFilter(booking({ status: "booked" }), "all")).toBe(true);
  });

  it("an unrecognised filter string falls through to 'all' semantics (defensive default)", () => {
    expect(matchesFilter(booking(), "all")).toBe(true);
  });
});
