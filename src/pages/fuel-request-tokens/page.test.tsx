import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";
const mock = vi.hoisted(() => ({ role: "owner", lookup: vi.fn(), result: null as unknown }));
const detail = { requestId: "request1", token: "BBV-AB12-CD34-EF56-7890", status: "pending", amountGhs: 200, createdAt: 1790000000000, canIssue: true, customer: { id: "driver1", fullName: "Kojo Driver", phone: "0541234567", accountNumber: "BBV-SW-000001", vehicleType: "Taxi", vehiclePlate: "GW123", ghanaCardNumber: "GHA-test-only", address: "Swedru", isActive: true }, branch: { id: "branch1", name: "Swedru Branch" }, registration: { fullName: "Kojo Online", vehicleNumber: "GW123", location: "Swedru", status: "verified", gpsAddress: "GA-123-4567", reviewedAt: 1790000000000, reviewerName: "Admin", reviewNote: "Identity checked" }, selfieUrl: "https://example.test/selfie" };
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
 const name = getFunctionName(ref);
 if (name === "users:getCurrentUserData") return { role: mock.role };
 if (name === "websiteMembers:lookupFuelToken") { if (args === "skip") return undefined; mock.lookup(args); return mock.result; }
 if (name === "transactions:getDriverBalance") return { totalOwed: 50, overdueCount: 1 };
} }));
beforeEach(() => { mock.role = "owner"; mock.result = detail; vi.clearAllMocks(); });
function Target() { const location = useLocation(); return <><h1>Fuel issue form</h1><p>{location.state?.websiteFuelToken}</p></>; }
function show() { render(<MemoryRouter initialEntries={["/fuel-request-tokens"]}><Routes><Route path="/fuel-request-tokens" element={<Page />} /><Route path="/credits/new" element={<Target />} /></Routes></MemoryRouter>); }
function lookup() { fireEvent.change(screen.getByLabelText("Customer fuel request token"), { target: { value: detail.token } }); fireEvent.click(screen.getByRole("button", { name: "Check token" })); }
it.each(["staff", "risk_manager", "financial_officer"])("keeps %s out of token lookup and customer details", role => { mock.role = role; show(); expect(screen.getByText("Admin or branch secretary access required.")).toBeVisible(); expect(mock.lookup).not.toHaveBeenCalled(); });
it.each(["owner", "branch_secretary"])("lets %s inspect details before an explicit review and continuation", role => {
 mock.role = role; show(); lookup();
 expect(screen.getByText("Kojo Driver")).toBeVisible(); expect(screen.getByText("GHA-test-only")).toBeVisible(); expect(screen.getByText("Swedru Branch")).toBeVisible(); expect(screen.getByRole("img", { name: "Customer verification selfie" })).toBeVisible();
 const next = screen.getByRole("button", { name: "Continue to fuel issue" }); expect(next).toBeDisabled();
 fireEvent.click(screen.getByRole("checkbox")); fireEvent.click(next);
 expect(screen.getByRole("heading", { name: "Fuel issue form" })).toBeVisible(); expect(screen.getByText(detail.token)).toBeVisible();
});
it("shows the issued record instead of another confirmation for used tokens", () => { mock.result = { ...detail, status: "fulfilled", canIssue: false, transactionId: "credit1" }; show(); lookup(); expect(screen.queryByRole("button", { name: "Continue to fuel issue" })).toBeNull(); expect(screen.getByRole("link", { name: "View issued fuel credit" })).toHaveAttribute("href", "/credits/credit1"); });
it("shows a generic safe message for wrong or out-of-branch tokens", () => { mock.result = null; show(); lookup(); expect(screen.getByRole("alert")).toHaveTextContent("unavailable in your assigned branch"); expect(screen.queryByText("Kojo Driver")).toBeNull(); });
