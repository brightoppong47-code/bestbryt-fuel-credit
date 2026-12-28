import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SessionGate } from "./SessionGate";

const mocks = vi.hoisted(() => ({ user: { _id:"owner", role:"owner" } as { _id:string; role:string } | null | undefined, signOut:vi.fn() }));
vi.mock("convex/react", () => ({ useQuery: () => mocks.user }));
vi.mock("@convex-dev/auth/react", () => ({ useAuthActions: () => ({ signOut:mocks.signOut }) }));
afterEach(() => { vi.restoreAllMocks(); mocks.user = { _id:"owner", role:"owner" }; mocks.signOut.mockReset(); });

function BrokenPage(): never { throw new Error("Protected query was invalidated"); }

it("keeps account status visible when a protected query fails during suspension", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(<SessionGate><BrokenPage/></SessionGate>);
  expect(screen.getByText("Checking account access")).toBeInTheDocument();
  mocks.user = null;
  view.rerender(<SessionGate><BrokenPage/></SessionGate>);
  expect(screen.getByText("Account not found")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:"Sign out"}));
  expect(mocks.signOut).toHaveBeenCalledOnce();
});

it("recovers from the protected query error after a role change", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(<SessionGate><BrokenPage/></SessionGate>);
  expect(screen.getByText("Checking account access")).toBeInTheDocument();
  mocks.user = { _id:"owner", role:"staff" };
  view.rerender(<SessionGate><p>Staff dashboard</p></SessionGate>);
  expect(screen.getByText("Staff dashboard")).toBeInTheDocument();
});
