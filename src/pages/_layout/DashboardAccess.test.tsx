import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getFunctionName } from "convex/server";
import AuthenticatedLayout from "./AppLayout";
const mock=vi.hoisted(()=>({role:"staff",heartbeat:vi.fn(()=>Promise.resolve())}));
vi.mock("convex/react",()=>({
 Authenticated:({children}:{children:React.ReactNode})=>children,
 Unauthenticated:()=>null,AuthLoading:()=>null,
 useMutation:()=>mock.heartbeat,
 useQuery:(ref:Parameters<typeof getFunctionName>[0])=>getFunctionName(ref)==="users:getCurrentUserData"
   ? {_id:"test",name:"Training User",role:mock.role,branchId:"north",branchIds:["north"]}
   : getFunctionName(ref)==="websiteMembers:notifications" ? [] : {}
}));
vi.mock("@convex-dev/auth/react",()=>({useAuthActions:()=>({signOut:vi.fn()})}));
vi.mock("@/hooks/use-app-appearance.ts",()=>({useAppAppearance:()=>({settings:{appIcon:"BB"}})}));
vi.mock("@/components/PasswordSignIn",()=>({PasswordSignIn:()=>null}));
vi.mock("./SessionGate.tsx",()=>({SessionGate:({children}:{children:React.ReactNode})=>children}));
beforeEach(()=>{mock.role="staff";vi.clearAllMocks();});
function show(path="/"){
 return render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<AuthenticatedLayout/>}><Route index element={<h1>Dashboard content</h1>}/><Route path="drivers" element={<h1>Customers content</h1>}/><Route path="credits" element={<h1>Credit content</h1>}/></Route></Routes></MemoryRouter>);
}
it.each(["owner","staff","branch_secretary","risk_manager","financial_officer"])("gives %s a Dashboard navigation entry and usable home page",role=>{
 mock.role=role;show();expect(screen.getByRole("heading",{name:"Dashboard content"})).toBeVisible();
 expect(screen.getByRole("link",{name:/^Dashboard$/})).toHaveAttribute("href","/");
});
it("keeps Finance out of customer pages while redirecting to its dashboard",async()=>{
 mock.role="financial_officer";show("/drivers");
 expect(await screen.findByRole("heading",{name:"Dashboard content"})).toBeVisible();
 expect(screen.queryByRole("heading",{name:"Customers content"})).not.toBeInTheDocument();
});
it("keeps Risk out of credit pages while redirecting to its dashboard",async()=>{
 mock.role="risk_manager";show("/credits");
 expect(await screen.findByRole("heading",{name:"Dashboard content"})).toBeVisible();
 expect(screen.queryByRole("heading",{name:"Credit content"})).not.toBeInTheDocument();
});


it.each(["owner", "staff", "branch_secretary", "risk_manager", "financial_officer"])("limits token navigation for %s to the intended issuers", role => {
 mock.role=role;show();
 if (["owner", "branch_secretary"].includes(role)) expect(screen.getByRole("link", { name: "Fuel Request Tokens" })).toHaveAttribute("href", "/fuel-request-tokens");
 else expect(screen.queryByRole("link", { name: "Fuel Request Tokens" })).toBeNull();
});
