import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { MemoryRouter, useLocation } from "react-router-dom";
import { getFunctionName } from "convex/server";
import SettingsPage from "./page";
const queries = vi.hoisted(() => ({ calls: [] as Array<{ name: string; args: unknown }> }));
vi.mock("convex/react", () => ({
  useQuery: (reference: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const name = getFunctionName(reference);
    queries.calls.push({ name, args });
    if (args === "skip") return undefined;
    if (name === "users:getCurrentUserData") return { _id: "owner", role: "owner" };
    if (name === "users:listStaff" || name === "users:listInvites" || name === "branches:listBranches") return [];
    return undefined;
  },
  useMutation: () => vi.fn(), useAction: () => vi.fn(),
}));
vi.mock("./_components/BackupRestore", () => ({ BackupRestore: () => <div>Backup screen</div> }));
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
