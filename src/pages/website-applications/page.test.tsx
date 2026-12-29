import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";

const mocks = vi.hoisted(() => ({ role: "owner", save: vi.fn(), list: vi.fn(), loadMore: vi.fn() }));
const row = { _id: "application1", reference: "BBV-WEB-example", fullName: "Kojo Driver", phone: "233541234567", vehicleNumber: "GW 1234-26", location: "Swedru", creditAmount: 200, submittedAt: 1790000000000, status: "pending" };
vi.mock("convex/react", () => ({
  useMutation: () => mocks.save,
  usePaginatedQuery: (...args: unknown[]) => { mocks.list(...args); return { results: [row], status: "CanLoadMore", loadMore: mocks.loadMore }; },
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref) === "users:getCurrentUserData" ? { role: mocks.role } : { ...row, vehicleType: "Taxi", businessName: "", gpsAddress: "GA-123-4567", fuelFrequency: "Daily", notes: "", selfieUrl: "https://example.test/selfie", consentAt: 1790000000000, events: [] },
}));
beforeEach(() => { mocks.role = "owner"; vi.clearAllMocks(); mocks.save.mockResolvedValue(undefined); });

it("does not load the inbox for non-admin accounts", () => {
  mocks.role = "staff";
  render(<MemoryRouter><Page /></MemoryRouter>);
  expect(screen.getByText("Admin access required.")).toBeInTheDocument();
  expect(mocks.list).not.toHaveBeenCalled();
});

it("shows applicant details and requires a note before recording a review", async () => {
  render(<MemoryRouter><Page /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Kojo Driver/ }));
  expect(screen.getByRole("img", { name: "Applicant verification selfie" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Approve request" })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Review note"), { target: { value: "Verified with applicant" } });
  fireEvent.click(screen.getByRole("button", { name: "Approve request" }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("saved successfully"));
  expect(mocks.save).toHaveBeenCalledWith({ applicationId: "application1", expectedStatus: "pending", status: "approved", note: "Verified with applicant" });
});

it("clears open personal details when changing the status filter and loads more in bounded pages", () => {
  render(<MemoryRouter><Page /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Kojo Driver/ }));
  fireEvent.click(screen.getByRole("button", { name: "Approved", exact: true }));
  expect(screen.queryByRole("img", { name: "Applicant verification selfie" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  expect(mocks.loadMore).toHaveBeenCalledWith(20);
});
