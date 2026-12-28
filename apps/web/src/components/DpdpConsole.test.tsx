import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { DpdpConsole, type ConsoleData } from "./DpdpConsole";

const base: ConsoleData = {
  orgName: "Acme", orgId: "o1", region: "India", generatedAt: "2026-12-26T14:00:00Z",
  urgent: { count: 2, first: "Review this risk" }, soon: 5, readiness: 46, setup: { done: 9, total: 18 },
  websites: { live: 2, active: 6 }, requests: { open: 12, late: 1, dueThisWeek: 3 },
};
const show = (d: ConsoleData) => render(<MemoryRouter><DpdpConsole d={d} /></MemoryRouter>);

afterEach(cleanup);
describe("DpdpConsole", () => {
  it("shows the real numbers it is given and the days left to 13 May 2027", () => {
    show(base);
    expect(screen.getByText(/138 days left \(13 May 2027\)/)).toBeTruthy();
    expect(screen.getByText("2 items")).toBeTruthy();
    expect(screen.getByText(/first: Review this risk/)).toBeTruthy();
    expect(screen.getByText("46 / 100")).toBeTruthy();
    expect(screen.getByText("2 of 6")).toBeTruthy();
    expect(screen.getByText(/1 late, 3 due this week/)).toBeTruthy();
    expect(screen.getByText("9 of 18 steps")).toBeTruthy();
  });
  it("says so plainly when nothing is urgent, nothing is scored and a section is not allowed", () => {
    show({ ...base, urgent: { count: 0, first: null }, readiness: null, websites: null, requests: null, setup: null });
    expect(screen.getByText("0, nothing urgent")).toBeTruthy();
    expect(screen.getByText("not scored yet")).toBeTruthy();
    expect(screen.queryByText("websites live")).toBeNull();
    expect(screen.queryByText("privacy requests")).toBeNull();
  });
  it("says the duties are in force once the date has passed", () => {
    show({ ...base, generatedAt: "2027-06-01T00:00:00Z" });
    expect(screen.getByText(/in force since 13 May 2027/)).toBeTruthy();
  });
});
