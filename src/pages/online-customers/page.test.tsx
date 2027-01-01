import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import Page from "./page";
const mock=vi.hoisted(()=>({role:"owner",approved:false,review:vi.fn(),inbox:vi.fn()}));
const row={_id:"member1",fullName:"Kojo Online",phone:"0541234567",vehicleNumber:"GW123",branchId:"branch1",branchName:"Swedru"};
vi.mock("convex/react",()=>({
 useQuery:(ref:Parameters<typeof getFunctionName>[0])=>{
  const name=getFunctionName(ref);
  if(name==="users:getCurrentUserData")return {role:mock.role};
  if(name==="websiteMembers:notifications")return [];
  if(name==="websiteMembers:details")return {...row,status:mock.approved?"verified":"pending",vehicleType:"Taxi",location:"Swedru",gpsAddress:"GA-123-4567",selfieUrl:null,reviews:[],requests:[],linkedCustomer:mock.approved?{id:"driver1",accountNumber:"BBV-SW-000001",active:true}:null};
 },
 usePaginatedQuery:(ref:Parameters<typeof getFunctionName>[0],args: {status?:string}|"skip")=>{
  if(getFunctionName(ref)==="websiteMembers:inbox"){
   mock.inbox(args);const status=mock.approved?"verified":"pending";
   return {results:args!=="skip"&&args.status===status?[{...row,status,...(mock.approved?{driverId:"driver1",accountNumber:"BBV-SW-000001",reviewedAt:1790000000000}: {})}]:[],status:"Exhausted",loadMore:vi.fn()};
  }
  return {results:[{_id:"driver1",fullName:"Kojo",phone:row.phone,vehiclePlate:"GW123"}],status:"Exhausted",loadMore:vi.fn()};
 },
 useMutation:(ref:Parameters<typeof getFunctionName>[0])=>getFunctionName(ref)==="websiteMembers:review"?mock.review:vi.fn().mockResolvedValue(null)
}));
beforeEach(()=>{mock.role="owner";mock.approved=false;vi.clearAllMocks();mock.review.mockImplementation(async()=>{mock.approved=true;});});
function show(){render(<MemoryRouter><Page/></MemoryRouter>);}
it("opens on verified online customers instead of unapproved registrations",()=>{mock.approved=true;show();expect(screen.getByRole("button",{name:"Verified Online Customers"})).toHaveAttribute("aria-pressed","true");expect(screen.getByText("Verified Online Customer",{exact:true})).toBeVisible();expect(screen.getByText(/Swedru · BBV-SW-000001/)).toBeVisible();expect(screen.getByRole("link",{name:"Open Fuel App customer account"})).toHaveAttribute("href","/drivers/driver1");});
it("moves an approved pending registration into the verified list immediately",async()=>{
 show();expect(screen.getByText(/No verified online customers yet/)).toBeVisible();
 fireEvent.click(screen.getByRole("button",{name:"Pending Registrations"}));
 fireEvent.click(screen.getByRole("button",{name:/Kojo Online/}));
 fireEvent.change(screen.getByLabelText("Matching branch customer"),{target:{value:"driver1"}});
 fireEvent.change(screen.getByLabelText("Verification note"),{target:{value:"Identity checked"}});
 fireEvent.click(screen.getByRole("button",{name:"Approve & verify online customer"}));
 await waitFor(()=>expect(mock.review).toHaveBeenCalledWith({memberId:"member1",status:"verified",driverId:"driver1",note:"Identity checked"}));
 await waitFor(()=>expect(screen.getByRole("button",{name:"Verified Online Customers"})).toHaveAttribute("aria-pressed","true"));
 expect(screen.getByText("Customer approved successfully and added to Verified Online Customers.")).toBeVisible();
 expect(screen.queryByRole("button",{name:"Approve & verify online customer"})).toBeNull();
 expect(screen.getByRole("link",{name:"Open Fuel App customer account"})).toBeVisible();
});
it.each(["staff","branch_secretary","financial_officer"])("keeps existing access restrictions for %s",role=>{mock.role=role;show();expect(screen.getByText("Admin or Risk Manager access required.")).toBeVisible();expect(mock.inbox).not.toHaveBeenCalled();});
