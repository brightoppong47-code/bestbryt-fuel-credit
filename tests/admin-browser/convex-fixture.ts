import {useCallback,useSyncExternalStore} from "react";
import {getFunctionName} from "convex/server";
let revision=0;
const listeners=new Set<()=>void>();
const state={
  branches:[
    {_id:"north",_creationTime:1,name:"North",code:"NOR",location:"North town",isActive:true,nextSequence:100,createdBy:"owner"},
    {_id:"east",_creationTime:2,name:"East",code:"EAS",location:"East town",isActive:true,nextSequence:1,createdBy:"owner"},
    {_id:"south",_creationTime:3,name:"South",code:"SOU",location:"South town",isActive:false,nextSequence:1,createdBy:"owner"}
  ],
  users:[
    {_id:"owner",_creationTime:1,name:"Training Owner",email:"owner@example.test",role:"owner",accountDisabled:false,loginMethod:"password"},
    {_id:"northStaff",_creationTime:2,name:"North Staff",email:"a-very-long-training-email-address-for-mobile-layout-validation@example.test",phone:"0000000000",role:"staff",branchId:"north",branchIds:["east"],accountDisabled:false,loginMethod:"password"},
    {_id:"eastStaff",_creationTime:3,name:"East Staff",email:"east@example.test",role:"branch_secretary",branchId:"east",accountDisabled:false,loginMethod:"password"},
    {_id:"risk",_creationTime:4,name:"Unassigned Risk",email:"risk@example.test",role:"risk_manager",branchId:"north",branchIds:[],accountDisabled:false,loginMethod:"password"}
  ] as any[],
  logs:[] as any[],actions:[] as any[],queries:[] as string[],delay:100
};
function notify(){revision++;listeners.forEach(fn=>fn());}
const subscribe=(fn:()=>void)=>{listeners.add(fn);return()=>{listeners.delete(fn);};};
function observed(){useSyncExternalStore(subscribe,()=>revision,()=>revision);}
const currentRole=new URLSearchParams(window.location.search).get("role") || "owner";
const name=(ref:any)=>getFunctionName(ref);
function queryValue(key:string,args:any={}):any{
  if(args==="skip")return undefined;
  state.queries.push(key);
  if(key==="users:getCurrentUserData")return {...state.users[0],role:currentRole};
  if(key==="team:listUsers" || key==="accountAdmin:listAccounts")return state.users;
  if(key==="branches:listBranches")return state.branches;
  if(key==="appSettings:getAppSettings")return {accountCreationEnabled:true,interestRatePercent:10};
  if(key==="accountAdmin:listAccountLogs")return state.logs.filter(log=>log.userId===args.userId);
  if(key==="team:report")return {complete:true,creditCount:0,principalIssued:0,paymentCount:0,principalRecovered:0,interestCollected:0,penaltiesCollected:0,totalPayments:0,upfrontInterest:0,totalCollections:0,customersCreated:0,editsRecorded:0,deletionsRecorded:0,otherDeletionOperations:0,bulkDeletionOperations:0,loginCount:0,unallocated:0,unknownBranch:0};
  if(key==="transactions:getRoleDashboard"){
    const global=currentRole==="owner"||currentRole==="financial_officer";
    const branches=global?state.branches:currentRole==="risk_manager"?state.branches.slice(0,2):state.branches.slice(0,1);
    return {role:currentRole,branches,hasScope:true,scopeLabel:args.branchId?branches.find(b=>b._id===args.branchId)?.name:global?"All branches":branches.map(b=>b.name).join(", "),
      generatedAt:new Date().toISOString(),customers:{total:3,active:2,inactive:1,owing:2,overdue:1,dueToday:1,registeredToday:1},
      personalCustomers:{total:2,active:1,inactive:1},balances:{outstandingGhs:190,overdueGhs:100,dueTodayGhs:40,openCredits:3},
      today:{creditsCount:205,creditsGhs:205,repaymentsCount:1,repaymentsGhs:10},
      attention:[{driverId:"dummy",name:"A very long training customer name for mobile layout",accountNumber:"NOR000001",branchName:"North",remainingGhs:150,overdue:true,earliestDueAt:"2026-12-29"}]};
  }
  throw new Error("Unconfigured isolated query: "+key);
}
async function mutate(key:string,args:any={}){
  // These are dummy state transitions, not backend authorization tests.
  state.actions.push({name:key,args});
  await new Promise(resolve=>setTimeout(resolve,state.delay));
  if(currentRole!=="owner")throw new Error("Administrator required");
  if(key==="branches:updateBranch"){const b=state.branches.find(b=>b._id===args.branchId);if(!b)throw new Error("Missing dummy branch");Object.assign(b,Object.fromEntries(Object.entries(args).filter(([k])=>k!=="branchId")));}
  else if(key==="branches:createBranch"){state.branches.push({_id:"branch"+state.branches.length,_creationTime:Date.now(),name:args.name,code:args.code,location:args.location,isActive:true,nextSequence:1,createdBy:"owner"});}
  else if(key==="team:editProfile"){Object.assign(state.users.find(u=>u._id===args.userId),{name:args.name,phone:args.phone});}
  else if(key==="users:updateUserRole"){Object.assign(state.users.find(u=>u._id===args.userId),{role:args.role,branchId:args.branchId,branchIds:args.branchIds});}
  else if(key==="accountAdmin:setAccountStatus"){const u=state.users.find(u=>u._id===args.userId);if(!u||u.role==="owner")throw new Error("Protected dummy account");u.accountDisabled=args.disabled;state.logs.push({_id:"log"+state.logs.length,userId:u._id,performedBy:"owner",action:args.disabled?"account_disabled":"account_reactivated",reason:args.reason,createdAt:Date.now()});}
  else if(key==="accountAdmin:createUser"){state.users.push({_id:"user"+state.users.length,_creationTime:Date.now(),name:args.name,email:args.email,role:args.role,branchId:args.branchId,branchIds:args.branchIds,accountDisabled:false,loginMethod:"password"});}
  else throw new Error("Unconfigured isolated mutation: "+key);
  notify();return {success:true};
}
export function useQuery(ref:any,args?:any){observed();return queryValue(name(ref),args);}
export function useMutation(ref:any){const key=name(ref);return useCallback((args:any)=>mutate(key,args),[key]);}
export const useAction=useMutation;
export function useConvex(){return {query:async(ref:any,args:any)=>queryValue(name(ref),args)};}
export function usePaginatedQuery(ref:any,args:any,_options:any){observed();const key=name(ref);if(!["team:timeline","team:accountAudit","team:historicalRecords"].includes(key))throw new Error("Unconfigured isolated paginated query: "+key);return {results:key==="team:accountAudit"?state.logs:[],status:"Exhausted",loadMore:()=>{}};}
(window as any).__fuelHarness={state,notify};

export const Authenticated=({children}:any)=>children;
export const Unauthenticated=()=>null;
export const AuthLoading=()=>null;
