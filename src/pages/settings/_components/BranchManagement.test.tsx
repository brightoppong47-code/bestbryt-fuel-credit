import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "convex/server";
import { MemoryRouter } from "react-router-dom";
import { BranchManagement } from "./BranchManagement";

const mocks = vi.hoisted(() => ({role:"owner",loading:false,create:vi.fn(),update:vi.fn()}));
vi.mock("convex/react",()=>({
  useQuery:(reference:Parameters<typeof getFunctionName>[0])=>{
    const name=getFunctionName(reference);
    if(name==="users:getCurrentUserData")return {_id:"owner",role:mocks.role};
    if(name==="branches:listBranches")return mocks.loading ? undefined : [
      {_id:"north",_creationTime:1,name:"North",code:"NOR",location:"Town",isActive:true,nextSequence:100,createdBy:"owner"},
      {_id:"south",_creationTime:2,name:"South",code:"SOU",isActive:false,nextSequence:1,createdBy:"owner"}
    ];
    if(name==="team:listUsers")return [
      {_id:"owner",role:"owner",accountDisabled:false},
      {_id:"finance",role:"financial_officer",accountDisabled:false},
      {_id:"staff",role:"staff",branchId:"north",accountDisabled:false},
      {_id:"risk",role:"risk_manager",branchIds:["north","south"],accountDisabled:false}
    ];
  },
  useMutation:(reference:Parameters<typeof getFunctionName>[0])=>getFunctionName(reference)==="branches:createBranch" ? mocks.create : mocks.update
}));
beforeEach(()=>{mocks.role="owner";mocks.loading=false;vi.clearAllMocks();mocks.create.mockResolvedValue("new");mocks.update.mockResolvedValue(null);});
it("gates branch controls to administrators",()=>{
  mocks.role="staff";render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  expect(screen.getByRole("alert")).toHaveTextContent("Administrator access required.");
  expect(screen.queryByRole("button",{name:"Add Branch"})).not.toBeInTheDocument();
});
it("filters by location and branch status",()=>{
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  fireEvent.change(screen.getByLabelText("Search branches"),{target:{value:"Town"}});
  expect(screen.getByText("North",{exact:true})).toBeInTheDocument();
  expect(screen.queryByText("South",{exact:true})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Filter branch status"),{target:{value:"inactive"}});
  expect(screen.getByRole("status")).toHaveTextContent("No branches match");
});
it("saves branch details without changing the code or account sequence",async()=>{
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  fireEvent.click(screen.getAllByRole("button",{name:"Edit branch"})[0]);
  expect(screen.getByLabelText("Branch code")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Branch name"),{target:{value:" North Central "}});
  fireEvent.click(screen.getByRole("button",{name:"Save branch"}));
  await waitFor(()=>expect(mocks.update).toHaveBeenCalledWith({branchId:"north",name:"North Central",location:"Town"}));
  expect(mocks.create).not.toHaveBeenCalled();
});
it("requires confirmation before marking a branch inactive",async()=>{
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  fireEvent.click(screen.getByRole("button",{name:"Mark inactive"}));
  expect(mocks.update).not.toHaveBeenCalled();
  expect(screen.getByText(/This does not suspend the assigned accounts/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button",{name:"Confirm branch status"}));
  await waitFor(()=>expect(mocks.update).toHaveBeenCalledWith({branchId:"north",isActive:false}));
});
it("creates a branch with a valid uppercase code",async()=>{
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  fireEvent.click(screen.getByRole("button",{name:"Add Branch"}));
  fireEvent.change(screen.getByLabelText("Branch name"),{target:{value:"East"}});
  fireEvent.change(screen.getByLabelText("Branch code"),{target:{value:"est"}});
  fireEvent.click(screen.getByRole("button",{name:"Create branch"}));
  await waitFor(()=>expect(mocks.create).toHaveBeenCalledWith({name:"East",code:"EST",location:undefined}));
});
it("keeps the dialog open when a branch update fails",async()=>{
  mocks.update.mockRejectedValueOnce(new Error("Failed"));
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  fireEvent.click(screen.getAllByRole("button",{name:"Edit branch"})[0]);
  fireEvent.click(screen.getByRole("button",{name:"Save branch"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the branch");
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("links each branch to its users without changing branch data",()=>{
  render(<MemoryRouter><BranchManagement/></MemoryRouter>);
  expect(screen.getAllByRole("link",{name:"View branch users"}).map(a=>a.getAttribute("href"))).toEqual(["/settings?tab=team&branch=north","/settings?tab=team&branch=south"]);
  expect(mocks.update).not.toHaveBeenCalled();
});
