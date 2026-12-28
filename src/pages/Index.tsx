import { useEffect, useState } from "react";
import { Authenticated, Unauthenticated, AuthLoading, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api.js";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Button } from "@/components/ui/button.tsx";
import { PasswordSignIn } from "@/components/PasswordSignIn";
import { Link } from "react-router-dom";
import type { Id } from "@/convex/_generated/dataModel.d.ts";
import { Users, Banknote, AlertTriangle, Fuel, Clock } from "lucide-react";

const money=(n:number)=>"GHS "+n.toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const roles={owner:"Admin",staff:"Staff",branch_secretary:"Branch Secretary",risk_manager:"Risk Manager",financial_officer:"Financial Officer"};
type Role=keyof typeof roles;
const actions:Record<Role,Array<[string,string]>>={
  owner:[["Register customer","/drivers/new"],["Issue fuel credit","/credits/new"],["Reports","/reports"],["Reconciliation","/reconciliation"]],
  staff:[["Register customer","/drivers/new"],["Issue fuel credit","/credits/new"],["Reports","/reports"],["Handovers","/handovers"]],
  branch_secretary:[["Register customer","/drivers/new"],["Issue fuel credit","/credits/new"],["End of day","/eod"],["Handovers","/handovers"]],
  risk_manager:[["Risk follow-up","/risk"],["Customers","/drivers"]],
  financial_officer:[["Reports","/reports"],["Reconciliation","/reconciliation"],["Handovers","/handovers"],["Fuel credit review","/credits"]],
};

export function DashboardInner(){
  const current=useQuery(api.users.getCurrentUserData);
  const [branch,setBranch]=useState("");
  const [refreshKey,setRefreshKey]=useState(()=>Math.floor(Date.now()/60000));
  useEffect(()=>{const timer=window.setInterval(()=>setRefreshKey(Math.floor(Date.now()/60000)),60000);return()=>window.clearInterval(timer);},[]);
  const data=useQuery(api.transactions.getRoleDashboard,current ? {branchId:branch ? branch as Id<"branches"> : undefined,refreshKey} : "skip");
  if(current===null)return <p role="alert" className="p-6">Your login is not linked to an active account. Contact the administrator.</p>;
  if(!data || !current)return <div role="status" className="space-y-4 p-4 md:p-6"><span className="sr-only">Loading dashboard</span><Skeleton className="h-10 w-56"/><div className="grid grid-cols-2 gap-3">{Array.from({length:6},(_,i)=><Skeleton key={i} className="h-28"/>)}</div></div>;
  const role=current.role as Role;
  const cards=[
    {label:"Total customers",value:String(data.customers.total),detail:"Customers in this scope",icon:Users},
    {label:"Active customers",value:String(data.customers.active),detail:"Marked active",icon:Users},
    {label:"Inactive customers",value:String(data.customers.inactive),detail:"Marked inactive",icon:Users},
    {label:"Customers owing",value:String(data.customers.owing),detail:"Unique customers with unpaid balances",icon:Banknote},
    {label:"Overdue customers",value:String(data.customers.overdue),detail:"Unpaid credits past their due time",icon:AlertTriangle},
    {label:"Customers due today",value:String(data.customers.dueToday),detail:"Includes overdue credits due earlier today",icon:Clock},
    {label:"Total outstanding",value:money(data.balances.outstandingGhs),detail:data.balances.openCredits+" unpaid credits",icon:Banknote},
    {label:"Overdue balance",value:money(data.balances.overdueGhs),detail:"Included in total outstanding",icon:AlertTriangle},
  ];
  return <div className="space-y-6 p-4 pb-10 md:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h1 className="text-2xl font-bold">My Dashboard</h1><p className="mt-1 break-words">Good day, {current.name?.split(" ")[0] || "there"} · {roles[role] ?? "User"}</p><p className="mt-1 text-sm text-muted-foreground break-words">Showing: {data.scopeLabel}</p></div>
      {data.branches.length>1 && <label className="block w-full text-sm sm:w-auto">Dashboard branch<select aria-label="Dashboard branch" className="mt-1 block w-full max-w-full rounded-lg border bg-background p-2 sm:max-w-72" value={branch} onChange={e=>setBranch(e.target.value)}><option value="">All permitted branches</option>{data.branches.map(b=><option key={b._id} value={b._id}>{b.name}{b.isActive ? "" : " (inactive)"}</option>)}</select></label>}
    </header>
    {!data.hasScope && <p role="alert" className="rounded-lg border p-4">No branch access is assigned. Ask Admin to assign your branch before viewing customer information.</p>}
    <p className="text-sm text-muted-foreground">Only your permitted customer branches are included. Active/inactive refers to the saved customer status. An inactive customer can still owe money.</p>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{cards.map(({label,value,detail,icon:Icon})=><Card key={label} className="min-w-0"><CardContent className="space-y-2 p-4"><Icon aria-hidden className="h-5 w-5 text-primary"/><p className="break-words text-xl font-bold tabular-nums">{value}</p><h2 className="text-sm font-semibold">{label}</h2><p className="text-xs text-muted-foreground">{detail}</p></CardContent></Card>)}</div>
    <section aria-label="My registered customers"><Card><CardHeader><CardTitle>Customers I registered</CardTitle></CardHeader><CardContent><div className="grid grid-cols-3 gap-3 text-center">{[["Total",data.personalCustomers.total],["Active",data.personalCustomers.active],["Inactive",data.personalCustomers.inactive]].map(([label,count])=><div key={label}><p className="text-2xl font-bold">{count}</p><p className="text-sm">{label}</p></div>)}</div><p className="mt-3 text-xs text-muted-foreground">Registered by your account within the selected permitted branches. This does not indicate sole ownership of those customers.</p></CardContent></Card></section>
    <Card><CardHeader><CardTitle>Today in your scope</CardTitle></CardHeader><CardContent className="grid grid-cols-2 gap-4"><div><Fuel aria-hidden className="mb-2 h-5 w-5 text-primary"/><p className="break-words text-lg font-bold">{money(data.today.creditsGhs)}</p><p className="text-sm">Fuel issued · {data.today.creditsCount} credits</p></div><div><Banknote aria-hidden className="mb-2 h-5 w-5 text-primary"/><p className="break-words text-lg font-bold">{money(data.today.repaymentsGhs)}</p><p className="text-sm">Repayments recorded · {data.today.repaymentsCount} receipts</p></div><p className="col-span-2 text-sm text-muted-foreground">{data.customers.registeredToday} customers registered today. Repayments recorded are not a count of cash verified or handed over. All dates use Ghana time.</p></CardContent></Card>
    <Card><CardHeader><CardTitle>Customers needing attention</CardTitle></CardHeader><CardContent className="space-y-3">{data.attention.length===0 ? <p className="text-sm text-muted-foreground">No customers owe money in this scope.</p> : <><p className="text-xs text-muted-foreground">Up to five customers, with overdue balances first. Each balance combines that customer's unpaid credits.</p>{data.attention.map(customer=><div key={customer.driverId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"><div className="min-w-0">{role==="financial_officer" ? <p className="break-words font-semibold">{customer.name}</p> : <Link to={"/drivers/"+customer.driverId} className="break-words font-semibold text-primary underline">{customer.name}</Link>}<p className="break-all text-xs text-muted-foreground">{customer.accountNumber} · {customer.branchName}</p></div><div><p className="font-bold">{money(customer.remainingGhs)}</p><p className={customer.overdue ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{customer.overdue ? "Overdue" : "Not overdue"}</p></div></div>)}</>}</CardContent></Card>
    {data.hasScope && <section aria-label="My available actions" className="flex flex-wrap gap-2">{(actions[role]??[]).map(([label,to])=><Button key={to} variant="outline" asChild><Link to={to}>{label}</Link></Button>)}</section>}
    <p className="text-xs text-muted-foreground">Updated {new Date(data.generatedAt).toLocaleString("en-GH",{timeZone:"Africa/Accra"})}. Refreshes every minute. Branch totals follow current customer assignments.</p>
  </div>;
}
export default function Index(){return <><AuthLoading><div role="status" className="p-6">Loading dashboard…</div></AuthLoading><Unauthenticated><div className="flex min-h-screen items-center justify-center p-6"><PasswordSignIn/></div></Unauthenticated><Authenticated><DashboardInner/></Authenticated></>;}
