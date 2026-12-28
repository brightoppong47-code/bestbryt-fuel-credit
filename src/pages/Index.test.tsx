import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { DashboardInner } from "./Index";
const mock=vi.hoisted(()=>({role:"staff",scope:true,args:{} as {branchId?:string},loading:false}));
vi.mock("@/components/PasswordSignIn",()=>({PasswordSignIn:()=>null}));
vi.mock("convex/react",()=>({
 Authenticated:()=>null,Unauthenticated:()=>null,AuthLoading:()=>null,
 useQuery:(ref:Parameters<typeof getFunctionName>[0],args:unknown)=>{
  if(getFunctionName(ref)==="users:getCurrentUserData")return {_id:"me",name:"Training Staff",role:mock.role};
  mock.args=args as typeof mock.args;
  if(mock.loading)return undefined;
  return {role:mock.role,hasScope:mock.scope,scopeLabel:"North",generatedAt:"2026-12-30T12:00:00.000Z",
   branches:mock.scope ? [{_id:"north",name:"North",isActive:true},{_id:"east",name:"East",isActive:true}] : [],
   customers:{total:3,active:2,inactive:1,owing:2,overdue:1,dueToday:1,registeredToday:1},
   personalCustomers:{total:2,active:1,inactive:1},balances:{outstandingGhs:190,overdueGhs:100,dueTodayGhs:40,openCredits:3},
   today:{creditsCount:205,creditsGhs:205,repaymentsCount:1,repaymentsGhs:10},
   attention:mock.scope ? [{driverId:"customer1",name:"Training Customer",accountNumber:"NOR001",branchName:"North",remainingGhs:150,overdue:true,earliestDueAt:"2026-12-29"}] : []};
 }
}));
beforeEach(()=>{mock.role="staff";mock.scope=true;mock.loading=false;mock.args={};});
const show=()=>render(<MemoryRouter><DashboardInner/></MemoryRouter>);
it("separates unique owing counts, customer status and personal registrations",()=>{
 show();expect(screen.getByRole("heading",{name:"My Dashboard"})).toBeVisible();
 for(const name of ["Total customers","Active customers","Inactive customers","Customers owing","Overdue customers"])expect(screen.getByRole("heading",{name})).toBeVisible();
 expect(within(screen.getByRole("region",{name:"My registered customers"})).getByText("2",{exact:true})).toBeVisible();
 expect(screen.getByText(/An inactive customer can still owe money/)).toBeVisible();
});
it("sends the selected permitted branch to the backend query",()=>{
 show();fireEvent.change(screen.getByLabelText("Dashboard branch"),{target:{value:"east"}});
 expect(mock.args.branchId).toBe("east");
});
it.each(["owner","staff","branch_secretary"])("shows operational shortcuts for %s",role=>{
 mock.role=role;show();expect(screen.getByRole("link",{name:"Issue fuel credit"})).toHaveAttribute("href","/credits/new");
 expect(screen.getByRole("link",{name:"Register customer"})).toBeVisible();
});
it("hides fuel issuance, registration and customer profile links for finance",()=>{
 mock.role="financial_officer";show();
 expect(screen.queryByRole("link",{name:"Issue fuel credit"})).not.toBeInTheDocument();
 expect(screen.queryByRole("link",{name:"Register customer"})).not.toBeInTheDocument();
 expect(screen.queryByRole("link",{name:"Training Customer"})).not.toBeInTheDocument();
 expect(screen.getByRole("link",{name:"Reconciliation"})).toBeVisible();
});
it("offers risk follow-up but no inaccessible operational or Reports shortcut",()=>{
 mock.role="risk_manager";show();
 expect(screen.getByRole("link",{name:"Risk follow-up"})).toHaveAttribute("href","/risk");
 expect(screen.queryByRole("link",{name:"Issue fuel credit"})).not.toBeInTheDocument();
 expect(screen.queryByRole("link",{name:"Reports"})).not.toBeInTheDocument();
});
it("shows branch assignment guidance without shortcuts when access is unassigned",()=>{
 mock.scope=false;show();expect(screen.getByRole("alert")).toHaveTextContent("No branch access is assigned.");
 expect(screen.queryByRole("region",{name:"My available actions"})).not.toBeInTheDocument();
});
it("provides an accessible loading state",()=>{
 mock.loading=true;show();expect(screen.getByRole("status")).toHaveTextContent("Loading dashboard");
 expect(screen.queryByRole("heading",{name:"Customers owing"})).not.toBeInTheDocument();
});
