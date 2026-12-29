import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { NAV, type NavPage } from "../layouts/navigation";
import { DpdpDutiesPage } from "../pages/dpdp-duties";
import { DUTIES, dutyCounts } from "./dpdp-duties";

afterEach(cleanup);
const flat = (pages: NavPage[]): string[] => pages.flatMap((p) => [p.path, ...(p.children ? flat(p.children) : [])]);

describe("DPDP duty map", () => {
  it("only links to screens that exist in the menu", () => {
    const paths = new Set(NAV.flatMap((s) => flat(s.pages)));
    for (const d of DUTIES) for (const w of d.where) expect(paths.has(w.path), `${d.duty} -> ${w.path}`).toBe(true);
  });
  it("says what stays with the company for every duty, and counts add up", () => {
    for (const d of DUTIES) { expect(d.yours.length).toBeGreaterThan(10); expect(d.does.length).toBeGreaterThan(10); }
    const c = dutyCounts();
    expect(c.built + c.partly + c.yours).toBe(DUTIES.length);
  });
  it("shows every duty, the legal caution and links under the company's address", () => {
    render(<MemoryRouter initialEntries={["/o/abc/dpdp/duties"]}><Routes><Route path="/o/:orgId/dpdp/duties" element={<DpdpDutiesPage />} /></Routes></MemoryRouter>);
    expect(screen.getAllByRole("listitem")).toHaveLength(DUTIES.length);
    expect(screen.getByText(/not legal advice/i)).toBeTruthy();
    expect(screen.getAllByRole("link", { name: "Privacy notice" })[0]?.getAttribute("href")).toBe("/o/abc/dpdp/notice");
  });
});
