import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./IssueCreditPage";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
const mock = vi.hoisted(() => ({ role: "branch_secretary", issue: vi.fn(), tokenLookup: vi.fn() }));
const token = "BBV-AB12-CD34-EF56-7890";
const details = { requestId: "request1", canIssue: true, amountGhs: 200, customer: { id: "driver1" }, branch: { name: "Swedru" } };
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("convex/react", () => ({
 useMutation: () => mock.issue,
 usePaginatedQuery: () => ({ results: [] }),
 useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  const name = getFunctionName(ref);
  if (name === "users:getCurrentUserData") return { role: mock.role };
  if (name === "websiteMembers:lookupFuelToken") { if (args === "skip") return undefined; mock.tokenLookup(args); return details; }
  if (name === "appSettings:getAppSettings") return { interestRatePercent: 10 };
  if (name === "drivers:getDriver") return args === "skip" ? undefined : { fullName: "Kojo Driver", accountNumber: "BBV-SW-000001" };
 }
}));
beforeEach(() => { mock.role = "branch_secretary"; vi.clearAllMocks(); mock.issue.mockResolvedValue("credit1"); });
function show() { render(<MemoryRouter initialEntries={[{ pathname: "/credits/new", state: { websiteFuelToken: token } }]}><Routes><Route path="/credits/new" element={<Page />} /><Route path="/credits/credit1" element={<p>Issued receipt</p>} /></Routes></MemoryRouter>); }
it("locks the online customer and amount, requires interest confirmation and submits the matching token", async () => {
 show();
 expect(screen.getByText("Kojo Driver")).toBeVisible();
 expect(screen.getByLabelText("Amount (GHS) *")).toHaveValue("200.00");
 expect(screen.getByLabelText("Amount (GHS) *")).toHaveAttribute("readonly");
 expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
 expect(screen.getByRole("button", { name: "Collect Interest to Continue" })).toBeDisabled();
 expect(mock.issue).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole("button", { name: /Collect Interest First/ }));
 fireEvent.click(screen.getByRole("button", { name: /Issue Credit/ }));
 await waitFor(() => expect(mock.issue).toHaveBeenCalledWith({ websiteFuelToken: token, driverId: "driver1", fuelAmountGhs: 200, interestCollectedUpfront: true, expectedInterestRatePercent: 10, notes: undefined }));
 expect(await screen.findByText("Issued receipt")).toBeVisible();
});
it("prevents a staff account from looking up or issuing an online token", () => {
 mock.role = "staff"; show();
 expect(screen.getByText("Admin or branch secretary access is required to confirm online fuel tokens.")).toBeVisible();
 expect(mock.tokenLookup).not.toHaveBeenCalled(); expect(mock.issue).not.toHaveBeenCalled();
});

it("shows a server token rejection clearly without navigating to a receipt", async () => {
 mock.issue.mockRejectedValue(new ConvexError("This token has already been processed and cannot issue fuel.")); show();
 fireEvent.click(screen.getByRole("button", { name: /Collect Interest First/ }));
 fireEvent.click(screen.getByRole("button", { name: /Issue Credit/ }));
 await waitFor(() => expect(toast.error).toHaveBeenCalledWith("This token has already been processed and cannot issue fuel."));
 expect(screen.queryByText("Issued receipt")).toBeNull();
});
