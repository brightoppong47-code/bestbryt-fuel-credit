import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import TeamPage from "./page";

const mocks = vi.hoisted(() => ({ role: "owner", mutation: vi.fn() }));
vi.mock("@/pages/settings/page.tsx", () => ({ AssignRoleDialog: () => null, CreateUserDialog: () => null }));
vi.mock("@/pages/settings/_components/AccountManagement.tsx", () => ({ ManageAccount: () => null }));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.mutation,
  useConvex: () => ({ query: vi.fn() }),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    if (name === "users:getCurrentUserData") return { _id:"owner", role:mocks.role };
    if (name === "branches:listBranches") return [{ _id:"north", name:"North", isActive:true }];
    if (name === "team:listUsers") return [
      { _id:"owner", _creationTime:1, name:"Owner", role:"owner", accountDisabled:false },
      { _id:"staff", _creationTime:2, name:"Staff Member", email:"staff@example.test", role:"staff", branchId:"north", accountDisabled:false },
    ];
    return undefined;
  },
}));
beforeEach(() => { mocks.role = "owner"; vi.clearAllMocks(); });

it("hides the team interface from non-administrators", () => {
  mocks.role = "staff";
  render(<MemoryRouter><TeamPage/></MemoryRouter>);
  expect(screen.getByText("Administrator access required.")).toBeInTheDocument();
  expect(screen.queryByRole("tab", {name:"Audit Log"})).not.toBeInTheDocument();
});

it("shows owner controls, protects the current role, and filters users", () => {
  render(<MemoryRouter><TeamPage/></MemoryRouter>);
  expect(screen.getByRole("heading", {name:"Team Management"})).toBeInTheDocument();
  expect(screen.getAllByRole("button", {name:"Role / branches"})[0]).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Filter branch"), {target:{value:"north"}});
  expect(screen.getByText("Owner", {exact:true})).toBeInTheDocument();
  expect(screen.getByText("Staff Member")).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search users"), {target:{value:"Staff Member"}});
  expect(screen.getByText("Staff Member")).toBeInTheDocument();
  expect(screen.queryByText("Owner", {exact:true})).not.toBeInTheDocument();
  expect(screen.getByRole("button", {name:"Deactivate"})).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", {name:"Audit Log"}));
  expect(screen.getByText("Account security")).toBeInTheDocument();
});
