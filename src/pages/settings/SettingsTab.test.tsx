import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi, beforeEach } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { getFunctionName } from "convex/server";
import SettingsPage from "./page";
const queries = vi.hoisted(() => ({ role: "owner", calls: [] as Array<{ name: string; args: unknown }> }));
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(reference);
    queries.calls.push({ name, args });
    if (args === "skip") return undefined;
    if (name === "users:getCurrentUserData") return { _id: "owner", role: queries.role };
    if (name === "users:listStaff" || name === "users:listInvites" || name === "branches:listBranches") return [];
    return undefined;
  },
  useMutation: () => vi.fn(), useAction: () => vi.fn(),
}));
vi.mock("./_components/BackupRestore", () => ({ BackupRestore: () => <div>Backup screen</div> }));
vi.mock("../team/page.tsx", () => ({ default: () => <div>User management screen</div> }));
vi.mock("./_components/BranchManagement.tsx", () => ({ BranchManagement: () => <div>Branch management screen</div> }));
beforeEach(() => { queries.role = "owner"; queries.calls = []; });
function Location() { return <p data-testid="location">{useLocation().search}</p>; }
it("keeps Backup in the URL and skips team queries when the page reopens", () => {
  queries.calls = [];
  const first = render(<MemoryRouter initialEntries={["/settings?tab=backup"]}><SettingsPage /><Location /></MemoryRouter>);
  expect(screen.getByText("Backup screen")).toBeInTheDocument();
  for (const name of ["users:listStaff", "users:listInvites", "branches:listBranches"]) {
    expect(queries.calls.filter(call => call.name === name).every(call => call.args === "skip")).toBe(true);
  }
  first.unmount();
  render(<MemoryRouter initialEntries={["/settings?tab=backup"]}><SettingsPage /><Location /></MemoryRouter>);
  expect(screen.getByText("Backup screen")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("?tab=backup");
});
it("puts the selected Backup tab into the URL", () => {
  render(<MemoryRouter initialEntries={["/settings"]}><SettingsPage /><Location /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /^Backup$/ }));
  expect(screen.getByText("Backup screen")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("?tab=backup");
});

it("opens Users by default and switches to a URL-persistent Branches section", async () => {
  render(<MemoryRouter initialEntries={["/settings?tab=team"]}><SettingsPage/><Location/></MemoryRouter>);
  expect(await screen.findByText("User management screen")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", {name:/^Branches$/}));
  expect(screen.getByText("Branch management screen")).toBeInTheDocument();
  expect(screen.getByTestId("location")).toHaveTextContent("?tab=branches");
  expect(screen.queryByText("User management screen")).not.toBeInTheDocument();
});
it("reopens Branches directly without loading the old team directory", () => {
  render(<MemoryRouter initialEntries={["/settings?tab=branches"]}><SettingsPage/></MemoryRouter>);
  expect(screen.getByText("Branch management screen")).toBeInTheDocument();
  expect(queries.calls.some(call => call.name === "users:listStaff" || call.name === "users:listInvites")).toBe(false);
});
it("hides settings and private directory queries from non-admin users", () => {
  queries.role = "staff";
  render(<MemoryRouter initialEntries={["/settings?tab=branches"]}><SettingsPage/></MemoryRouter>);
  expect(screen.getByRole("alert")).toHaveTextContent("Administrator access required.");
  expect(screen.queryByText("Branch management screen")).not.toBeInTheDocument();
  expect(queries.calls.every(call => call.name === "users:getCurrentUserData")).toBe(true);
});

it("clears the user branch filter when opening another settings section",()=>{
  render(<MemoryRouter initialEntries={["/settings?tab=team&branch=north"]}><SettingsPage/><Location/></MemoryRouter>);
  fireEvent.click(screen.getByRole("button",{name:/^Branches$/}));
  expect(screen.getByTestId("location")).toHaveTextContent("?tab=branches");
  expect(screen.getByTestId("location").textContent).not.toContain("branch=north");
});
