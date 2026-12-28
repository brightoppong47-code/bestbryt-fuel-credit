import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import TeamPage from "./page";

const mocks = vi.hoisted(() => ({ role: "owner", mutation: vi.fn(), save: vi.fn(), table: vi.fn(), query: vi.fn() }));
vi.mock("@/pages/settings/_components/TeamDialogs.tsx", () => ({ AssignRoleDialog: () => null, CreateUserDialog: () => null }));
vi.mock("@/pages/settings/_components/AccountManagement.tsx", () => ({ ManageAccount: () => null }));
vi.mock("convex/react", () => ({
  useMutation: () => mocks.mutation,
  useConvex: () => ({ query: mocks.query }),
  usePaginatedQuery: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(ref);
    if (name === "users:getCurrentUserData") return { _id:"owner", role:mocks.role };
    if (name === "branches:listBranches") return [{ _id:"north", name:"North", isActive:true }];
    if (name === "team:listUsers") return [
      { _id:"owner", _creationTime:1, name:"Owner", role:"owner", accountDisabled:false },
      { _id:"staff", _creationTime:2, name:"Staff Member", email:"staff@example.test", role:"staff", branchId:"north", accountDisabled:false },
    ];
    if (name === "appSettings:getAppSettings") return {logoUrl:"https://test.invalid/logo.png"};
    if (name === "team:report") return {complete:true,creditCount:1,principalIssued:100,paymentCount:1,totalPayments:50,principalRecovered:40,interestCollected:10,penaltiesCollected:0,upfrontInterest:0,totalCollections:50,customersCreated:1,editsRecorded:0,deletionsRecorded:1,otherDeletionOperations:2,bulkDeletionOperations:3,loginCount:1,unallocated:0,unknownBranch:0};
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

vi.mock("jspdf", () => ({ jsPDF: class {
  setFontSize() {}
  text() {}
  addPage() {}
  splitTextToSize(value: string) { return [value]; }
  save = mocks.save;
} }));
vi.mock("jspdf-autotable", () => ({ default: mocks.table }));

it("exports staff financial and deletion summaries even if the logo fails", async () => {
  mocks.query.mockResolvedValue({page:[],continueCursor:"",isDone:true});
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Logo unavailable")));
  try {
    render(<MemoryRouter><TeamPage/></MemoryRouter>);
    fireEvent.click(screen.getByRole("tab", {name:"User Activities"}));
    fireEvent.change(screen.getByLabelText("Team member"), {target:{value:"staff"}});
    fireEvent.click(screen.getByRole("button", {name:"Download PDF"}));
    await waitFor(()=>expect(mocks.save).toHaveBeenCalledWith(expect.stringMatching(/^staff-activity-.*\.pdf$/)));
    expect(mocks.table).toHaveBeenCalledTimes(3);
    expect(mocks.table.mock.calls[0][1].body).toEqual(expect.arrayContaining([
      ["Other individual deletion operations","2"],
      ["Bulk clearing operations (not record count)","3"]
    ]));
  } finally { vi.unstubAllGlobals(); }
});

it("embeds user management without a second page heading", () => {
  render(<MemoryRouter><TeamPage embedded/></MemoryRouter>);
  expect(screen.getByRole("heading", {name:"Users",level:2})).toBeInTheDocument();
  expect(screen.queryByRole("heading", {name:"Team Management"})).not.toBeInTheDocument();
});
it("explains when no users match a search", () => {
  render(<MemoryRouter><TeamPage embedded/></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Search users"),{target:{value:"No such member"}});
  expect(screen.getByRole("status")).toHaveTextContent("No users match these filters");
});

function CurrentUrl(){return <p data-testid="current-url">{useLocation().search}</p>;}
it("reads a branch shortcut and clears all directory filters",()=>{
  render(<MemoryRouter initialEntries={["/settings?tab=team&branch=north"]}><TeamPage embedded/><CurrentUrl/></MemoryRouter>);
  expect(screen.getByLabelText("Filter branch")).toHaveValue("north");
  fireEvent.change(screen.getByLabelText("Search users"),{target:{value:"Missing"}});
  expect(screen.getByRole("status")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Clear user filters"}));
  expect(screen.getByLabelText("Search users")).toHaveValue("");
  expect(screen.getByLabelText("Filter branch")).toHaveValue("all");
  expect(screen.getByTestId("current-url")).toHaveTextContent("?tab=team");
  expect(screen.getByText("Staff Member")).toBeInTheDocument();
});
it("keeps a profile open and disables inputs while saving",async()=>{
  let finish: (()=>void) | undefined;
  mocks.mutation.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
  render(<MemoryRouter><TeamPage embedded/></MemoryRouter>);
  fireEvent.click(screen.getAllByRole("button",{name:"Edit"})[1]);
  fireEvent.change(screen.getByLabelText("Full name"),{target:{value:"Updated Staff"}});
  fireEvent.click(screen.getByRole("button",{name:"Save changes"}));
  expect(screen.getByLabelText("Full name")).toBeDisabled();
  expect(screen.getByRole("button",{name:"Cancel"})).toBeDisabled();
  expect(mocks.mutation).toHaveBeenCalledTimes(1);
  finish?.();
  await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});
