import { fireEvent, render, screen, within, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import DailyFuelReport, { dailyFuelPdf } from "./DailyFuelReport";
const state = vi.hoisted(() => ({ bills: [] as Array<Record<string, unknown>>, args: undefined as unknown }));
vi.mock("convex/react", () => ({ useQuery: (_query: unknown, args: unknown) => {
  if (args && Object.keys(args).length === 0) return [{ _id: "branch1", name: "Branch A" }];
  state.args = args;
  return state.bills;
} }));
afterEach(cleanup);
const bill = (id: string, fuel: number) => ({ billId: id, customer: "Ama Driver", account: "A001", branch: "Branch A", issuedAt: "2026-11-30T10:00:00Z", fuelGhs: fuel, status: "paid" });
it("lists each customer fuel issue, totals paid credits, and applies branch/date filters", () => {
  state.bills = [bill("one", 100), bill("two", 250)];
  render(<DailyFuelReport />);
  const table = screen.getByRole("table", { name: "Customer fuel issues" });
  expect(within(table).getAllByText("Ama Driver")).toHaveLength(2);
  expect(within(table).getAllByText("A001")).toHaveLength(2);
  expect(within(table).getByText("100.00")).toBeInTheDocument();
  expect(within(table).getByText("250.00")).toBeInTheDocument();
  expect(within(table).getByText("GHS 350.00")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Daily fuel from date"), { target: { value: "2026-11-01" } });
  fireEvent.change(screen.getByLabelText("Daily fuel branch"), { target: { value: "branch1" } });
  expect(state.args).toMatchObject({ branchId: "branch1", fromDate: "2026-11-01" });
});
it("exports all customer issues in a multipage PDF", () => {
  state.bills = Array.from({ length: 160 }, (_, i) => ({ ...bill(`bill-${i}`, 100), customer: `Driver-${i}` }));
  const rows = state.bills.map(b => [String(b.issuedAt), String(b.customer), "A001", "Branch A", "100.00"]);
  const doc = dailyFuelPdf([["2026-11-30", "16,000.00"]], rows, ["Date", "Fuel"], ["Date", "Customer", "Account", "Branch", "Fuel"], 16000, "Branch A", "2026-11-01", "2026-11-30");
  expect(doc.getNumberOfPages()).toBeGreaterThan(2);
  expect(doc.output()).toContain("Driver-159");
  expect(doc.output()).toContain("16,000.00");
});
