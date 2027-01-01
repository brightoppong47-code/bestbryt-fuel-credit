import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { PaystackTests } from "./PaystackTests";
const mock = vi.hoisted(() => ({ ready: false, start: vi.fn(), check: vi.fn() }));
const reference = "BBV-TEST-" + "a".repeat(32);
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref) === "paystackTests:readiness" ? { enabled: mock.ready, configured: mock.ready } : [{ reference, amountGhs: 100, status: "pending", createdAt: 1790000000000 }],
  useAction: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref) === "paystackTests:start" ? mock.start : mock.check,
}));
beforeEach(() => { vi.clearAllMocks(); mock.ready = false; mock.check.mockResolvedValue({ status: "success", mode: "test" }); });
function show(search = "") { render(<MemoryRouter initialEntries={["/settings?tab=payments" + search]}><PaystackTests /></MemoryRouter>); }
it("disables checkout until server test configuration is ready and never collects keys", () => {
  show(); expect(screen.getByRole("button", { name: "Start test checkout" })).toBeDisabled();
  expect(screen.getByText(/TEST MODE/)).toBeVisible(); expect(screen.queryByLabelText(/secret key/i)).toBeNull();
});
it("requires provider verification after a callback and explains test isolation", async () => {
  mock.ready = true; show("&reference=" + reference);
  expect(mock.check).not.toHaveBeenCalled();
  expect(screen.getByText("Returning to this page does not confirm payment.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Check returned test" }));
  await waitFor(() => expect(mock.check).toHaveBeenCalledWith({ reference }));
  expect(await screen.findByText(/Sandbox payment confirmed/)).toHaveTextContent("no customer debt, repayment, receipt or trading balance was changed");
});
it("does not trust arbitrary callback references", () => {
  mock.ready = true; show("&reference=untrusted");
  expect(screen.queryByRole("button", { name: "Check returned test" })).toBeNull(); expect(mock.check).not.toHaveBeenCalled();
});
it("retains the same request ID after a network error so retries cannot start twice", async () => {
  mock.ready = true; mock.start.mockRejectedValue(new Error("Provider unavailable")); show();
  fireEvent.change(screen.getByLabelText("Your email for test checkout"), { target: { value: "admin@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Start test checkout" }));
  await screen.findByText("Provider unavailable"); const first = mock.start.mock.calls[0][0];
  fireEvent.click(screen.getByRole("button", { name: "Start test checkout" }));
  await waitFor(() => expect(mock.start).toHaveBeenCalledTimes(2)); expect(mock.start.mock.calls[1][0]).toEqual(first);
});
