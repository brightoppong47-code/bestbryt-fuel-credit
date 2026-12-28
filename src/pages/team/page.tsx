import { useEffect, useState } from "react";
import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { Link, useSearchParams } from "react-router-dom";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { api } from "@/convex/_generated/api.js";
import type { Id } from "@/convex/_generated/dataModel.d.ts";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { AssignRoleDialog, CreateUserDialog } from "@/pages/settings/_components/TeamDialogs.tsx";
import { ManageAccount } from "@/pages/settings/_components/AccountManagement.tsx";
import { assignedBranchesFor } from "@/pages/settings/_components/teamAssignment";

const ROLES = { owner: "Administrator", staff: "Staff", branch_secretary: "Branch Secretary", risk_manager: "Risk Manager", financial_officer: "Financial Officer" } as const;
type Role = keyof typeof ROLES;
type TeamUser = { _id: Id<"users">; _creationTime: number; name?: string; email?: string; phone?: string; image?: string; role: Role; branchId?: Id<"branches">; branchIds?: Id<"branches">[]; accountDisabled: boolean; loginMethod?: "password"; lastObservedAt?: number; lastPasswordLoginAt?: number };
const dateTime = (value?: number) => value ? new Intl.DateTimeFormat("en-GH", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra" }).format(value) : "Not recorded";
const day = (d: Date) => d.toISOString().slice(0, 10);
const money = (n: number | null) => n === null ? "Unavailable" : `GHS ${n.toFixed(2)}`;

export default function TeamPage({ embedded = false }: { embedded?: boolean } = {}) {
  const current = useQuery(api.users.getCurrentUserData);
  if (current === undefined) return <div className="p-6">Loading…</div>;
  if (!current || current.role !== "owner") return <div className="p-6">Administrator access required.</div>;
  return <TeamManagement currentId={current._id} embedded={embedded} />;
}

function TeamManagement({ currentId, embedded }: { currentId: Id<"users">; embedded: boolean }) {
  const users = useQuery(api.team.listUsers, {});
  const branches = useQuery(api.branches.listBranches);
  const [tab, setTab] = useState<"users" | "activities" | "audit">("users");
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [params,setParams] = useSearchParams();
  const branch = params.get("branch") || "all";
  const setBranch = (value:string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    if(value === "all") next.delete("branch"); else next.set("branch",value);
    return next;
  }, {replace:true});
  const [status, setStatus] = useState("all");
  const [selected, setSelected] = useState<Id<"users">>();
  const [create, setCreate] = useState(false);
  const [roleUser, setRoleUser] = useState<TeamUser>();
  const [editUser, setEditUser] = useState<TeamUser>();
  const [manage, setManage] = useState<{ user: TeamUser; op: "email" | "password" | "status" | "history" }>();
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);
  if (!users || !branches) return <div className="p-6">Loading team…</div>;
  const branchNames = (u: TeamUser) => u.role === "owner" || u.role === "financial_officer" ? "All branches" : assignedBranchesFor(u).map(id => branches.find(b => b._id === id)?.name ?? "Unknown branch").join(", ") || "Unassigned";
  const filtered = users.filter(u => `${u.name ?? ""} ${u.email ?? ""}`.toLowerCase().includes(search.toLowerCase()) && (role === "all" || u.role === role) && (status === "all" || (status === "inactive") === u.accountDisabled) && (branch === "all" || u.role === "owner" || u.role === "financial_officer" || assignedBranchesFor(u).includes(branch)));
  const today = new Date(now).toISOString().slice(0, 10);
  const online = (u: TeamUser) => !u.accountDisabled && !!u.lastObservedAt && now - u.lastObservedAt < 300_000;
  const labels: [string, number][] = [["Total users", users.length], ["Not suspended", users.filter(u => !u.accountDisabled).length], ["Suspended", users.filter(u => u.accountDisabled).length], ["Password sign-ins today", users.filter(u => u.lastPasswordLoginAt && day(new Date(u.lastPasswordLoginAt)) === today).length], ["Recently online", users.filter(online).length]];
  const Heading = embedded ? "h2" : "h1";
  return <div className={embedded ? "space-y-6" : "mx-auto max-w-7xl space-y-6 p-4 md:p-8"}>
    <div className="flex flex-wrap justify-between gap-3"><div><Heading className="text-2xl font-bold">{embedded ? "Users" : "Team Management"}</Heading><p className="text-muted-foreground">Manage access and review recorded team activity.</p></div><Button onClick={() => setCreate(true)}>Create user</Button></div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{labels.map(([label, count]) => <Card key={label}><CardContent className="p-4"><div className="text-sm text-muted-foreground">{label}</div><div className="mt-1 text-2xl font-bold">{count}</div></CardContent></Card>)}</div>
    <p className="text-xs text-muted-foreground">Sign-ins and online presence are recorded only after this feature is activated. Recent presence is an estimate; an unsuspended historical account may not have a password login.</p>
    <div className="flex flex-wrap gap-2" role="tablist">{([["users", "User List"], ["activities", "User Activities"], ["audit", "Audit Log"]] as const).map(([id, label]) => <Button role="tab" aria-selected={tab === id} key={id} variant={tab === id ? "default" : "outline"} onClick={() => setTab(id)}>{label}</Button>)}</div>
    {tab === "users" && <><div className="grid gap-2 md:grid-cols-4"><Input aria-label="Search users" placeholder="Search name or email" value={search} onChange={e => setSearch(e.target.value)}/><select aria-label="Filter role" className="rounded border bg-background p-2" value={role} onChange={e => setRole(e.target.value)}><option value="all">All roles</option>{Object.entries(ROLES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select aria-label="Filter branch" className="rounded border bg-background p-2" value={branch} onChange={e => setBranch(e.target.value)}><option value="all">All branches</option>{branch !== "all" && !branches.some(b=>b._id === branch) && <option value={branch} disabled>Unavailable branch</option>}{branches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}</select><select aria-label="Filter account status" className="rounded border bg-background p-2" value={status} onChange={e => setStatus(e.target.value)}><option value="all">All statuses</option><option value="active">Not suspended</option><option value="inactive">Suspended</option></select></div>
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted-foreground">{filtered.length} of {users.length} users shown{branch !== "all" ? ". Admin and Financial Officer retain all-branch access." : "."}</p><Button variant="outline" size="sm" onClick={()=>{setSearch("");setRole("all");setStatus("all");setBranch("all");}}>Clear user filters</Button></div>
      {filtered.length === 0 && <p role="status" className="rounded-lg border p-6 text-muted-foreground">No users match these filters. Try another search or branch.</p>}<div className="grid gap-3 lg:grid-cols-2">{filtered.map(u => <Card key={u._id}><CardContent className="space-y-3 p-4"><div className="flex gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/10 font-bold text-primary">{u.image ? <img className="h-full w-full object-cover" src={u.image} alt=""/> : (u.name || u.email || "?").slice(0, 1).toUpperCase()}</div><div className="min-w-0 break-words"><div className="font-semibold">{u.name || "Unnamed user"}</div><div className="text-sm text-muted-foreground break-all">{u.email || "No email"} {u.phone ? `· ${u.phone}` : ""}</div><div className="text-sm">{ROLES[u.role]} · {branchNames(u)}</div></div></div><div className="text-sm"><span className={u.accountDisabled ? "font-medium text-red-600" : "font-medium text-green-700"}>{u.accountDisabled ? "Suspended" : "Not suspended"}</span> · {online(u) ? "Recently online" : "Not recently observed"}<br/>Last recorded sign-in: {dateTime(u.lastPasswordLoginAt)}<br/>Last observed: {dateTime(u.lastObservedAt)}<br/>Record created: {dateTime(u._creationTime)}</div><div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => { setSelected(u._id); setTab("activities"); }}>Activities</Button><Button size="sm" variant="outline" onClick={() => setEditUser(u)}>Edit</Button><Button size="sm" variant="outline" onClick={() => setManage({ user:u,op:"history" })}>Account history</Button><Button size="sm" variant="outline" disabled={u._id === currentId} title={u._id === currentId ? "You cannot change your own owner role" : undefined} onClick={() => setRoleUser(u)}>Role / branches</Button>{u.role !== "owner" && <><Button size="sm" variant="outline" onClick={() => setManage({ user: u, op: "email" })}>Email</Button><Button size="sm" variant="outline" onClick={() => setManage({ user: u, op: "password" })}>Reset password</Button><Button size="sm" variant="outline" onClick={() => setManage({ user: u, op: "status" })}>{u.accountDisabled ? "Reactivate" : "Deactivate"}</Button></>}</div></CardContent></Card>)}</div></>}
    {tab === "activities" && <><label className="block text-sm">Team member<select aria-label="Team member" className="mt-1 block w-full max-w-sm rounded border bg-background p-2" value={selected ?? ""} onChange={e => setSelected(e.target.value as Id<"users">)}><option value="">Select a user</option>{users.map(u => <option key={u._id} value={u._id}>{u.name || u.email || "Unnamed"}</option>)}</select></label>{selected && users.some(u => u._id === selected) && <Activity key={selected} user={users.find(u => u._id === selected)!} users={users} branches={branches} branchNames={branchNames}/>}</>}
    {tab === "audit" && <Audit users={users}/>}
    {create && <CreateUserDialog open onClose={() => setCreate(false)}/>}
    {roleUser && <AssignRoleDialog open userId={roleUser._id} userName={roleUser.name || roleUser.email || "User"} currentRole={roleUser.role} currentBranchId={roleUser.branchId} currentBranchIds={roleUser.branchIds} onClose={() => setRoleUser(undefined)}/>}
    {editUser && <EditProfile user={editUser} close={() => setEditUser(undefined)}/>}
    {manage && <ManageAccount account={manage.user} operation={manage.op} accounts={users} close={() => setManage(undefined)}/>}
  </div>;
}

function EditProfile({ user, close }: { user: TeamUser; close: () => void }) {
  const save = useMutation(api.team.editProfile);
  const [name,setName] = useState(user.name ?? "");
  const [phone,setPhone] = useState(user.phone ?? "");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  return <Dialog open onOpenChange={open=>{if(!open && !busy)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Edit user</DialogTitle></DialogHeader>
    <form className="space-y-3" onSubmit={async e=>{
      e.preventDefault();if(busy || !name.trim())return;
      setBusy(true);setError("");
      try {await save({userId:user._id,name:name.trim(),phone:phone.trim()});close();}
      catch {setError("Could not update the user. Please try again.");}
      finally {setBusy(false);}
    }}>
      <label className="block text-sm">Full name<Input required maxLength={120} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
      <label className="block text-sm">Phone<Input maxLength={40} value={phone} disabled={busy} onChange={e=>setPhone(e.target.value)}/></label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save changes"}</Button></div>
    </form></DialogContent></Dialog>;
}

function Activity({ user, users, branches, branchNames }: { user: TeamUser; users: TeamUser[]; branches: { _id: Id<"branches">; name: string }[]; branchNames: (u: TeamUser) => string }) {
  const [start, setStart] = useState(() => day(new Date(Date.now() - 6 * 86400_000))); const [end, setEnd] = useState(() => day(new Date())); const [branchId, setBranchId] = useState("");
  const [kind, setKind] = useState("");
  const [compare, setCompare] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false); const [pdfError, setPdfError] = useState("");
  const client = useConvex(); const settings = useQuery(api.appSettings.getAppSettings);
  const startMs = Date.parse(`${start}T00:00:00Z`), endMs = Date.parse(`${end}T00:00:00Z`) + 86400_000;
  const valid = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs && endMs - startMs <= 366 * 86400_000;
  const report = useQuery(api.team.report, valid ? { userId: user._id, start: startMs, end: endMs, branchId: branchId ? branchId as Id<"branches"> : undefined } : "skip");
  const activity = usePaginatedQuery(api.team.timeline, valid ? { userId: user._id, start: startMs, end: endMs, branchId: branchId ? branchId as Id<"branches"> : undefined, kind: kind || undefined } : "skip", { initialNumItems: 25 });
  const rows: [string, string][] = report?.complete ? [["Fuel credits issued", String(report.creditCount)], ["Fuel principal issued", money(report.principalIssued)], ["Repayments recorded", String(report.paymentCount)], ["Principal recovered", money(report.principalRecovered)], ["Interest collected", money(report.interestCollected)], ["Penalties collected", money(report.penaltiesCollected)], ["Repayments collected", money(report.totalPayments)], ["Upfront interest collected", money(report.upfrontInterest)], ["Total collections", money(report.totalCollections)], ["Customer records created or imported", report.customersCreated === null ? "Unavailable by branch" : String(report.customersCreated)], ["Transaction edits recorded since monitoring began", report.editsRecorded === null ? "Unavailable by branch" : String(report.editsRecorded)], ["Transaction deletions recorded since monitoring began", report.deletionsRecorded === null ? "Unavailable by branch" : String(report.deletionsRecorded)], ["Other individual deletion operations", report.otherDeletionOperations == null ? "Unavailable by branch" : String(report.otherDeletionOperations)], ["Bulk clearing operations (not record count)", report.bulkDeletionOperations == null ? "Unavailable by branch" : String(report.bulkDeletionOperations)], ["Expenses", "Unavailable: no expense ledger"], ["Password sign-ins recorded since monitoring began", report.loginCount === null ? "Unavailable by branch" : String(report.loginCount)]] : [];
  const exportPdf = async () => {
    if (!report?.complete) return;
    setPdfBusy(true); setPdfError("");
    try {
      const events: Array<{ occurredAt:number; description:string; amountGhs?:number; customerName?:string; transactionId?:string }> = [];
      let cursor: string | null = null; let done = false;
      while (!done) {
        const page: { page: Array<{occurredAt:number; description:string; amountGhs?:number; customerName?:string; transactionId?:string}>; continueCursor:string; isDone:boolean } = await client.query(api.team.timeline, { userId:user._id, start:startMs, end:endMs, branchId:branchId ? branchId as Id<"branches"> : undefined, kind:kind || undefined, paginationOpts:{ numItems:100, cursor } });
        events.push(...page.page); cursor = page.continueCursor; done = page.isDone;
        if (events.length > 2000 || (!done && events.length >= 2000)) throw new Error("This report has too many events; select a shorter period.");
      }
      const historical: Array<{ id:string; occurredAt:number; type:string; customerName?:string; transactionId?:string; amountGhs?:number; branchId?:string }> = [];
      const sourceByKind = { fuel_issued:"credits", payment_recorded:"payments", customer_registered:"customers" } as const;
      const selectedSource = sourceByKind[kind as keyof typeof sourceByKind];
      const sources: Array<"credits" | "payments" | "customers"> = kind ? (selectedSource ? [selectedSource] : []) : ["credits", "payments", "customers"];
      for (const source of sources) {
        let historicalCursor:string | null = null; let historicalDone = false;
        while (!historicalDone) {
          const page: { page:Array<{ id:string; occurredAt:number; type:string; customerName?:string; transactionId?:string; amountGhs?:number; branchId?:string }>; continueCursor:string; isDone:boolean } = await client.query(api.team.historicalRecords, { userId:user._id, start:startMs, end:endMs, branchId:branchId ? branchId as Id<"branches"> : undefined, source, paginationOpts:{ numItems:100, cursor:historicalCursor } });
          historical.push(...page.page); historicalCursor = page.continueCursor; historicalDone = page.isDone;
          if (historical.length > 2000 || (!historicalDone && historical.length >= 2000)) throw new Error("This report has too many business records; select a shorter period.");
        }
      }
      historical.sort((a, b) => b.occurredAt - a.occurredAt || a.id.localeCompare(b.id));
      const pdf = new jsPDF();
      if (settings?.logoUrl) {
        try {
          const response = await fetch(settings.logoUrl); if (!response.ok) throw new Error("Logo unavailable");
          const blob = await response.blob();
          const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("Logo unavailable")); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob); });
          pdf.addImage(data, blob.type.includes("png") ? "PNG" : "JPEG", 174, 9, 20, 20);
        } catch { /* Keep the report downloadable with its text letterhead. */ }
      }
      pdf.setFontSize(16); pdf.text("BESTBRYT Fuel Ventures", 14, 18); pdf.setFontSize(10); pdf.text(`Staff activity: ${user.name || user.email || "User"}`, 14, 27); pdf.text(`${ROLES[user.role]} - ${branchNames(user)}`, 14, 34); pdf.text(`Period: ${start} to ${end} (Ghana time)`, 14, 41); pdf.text(`Generated: ${dateTime(Date.now())}`, 14, 48);
      const selectedBranch = branches.find(b => b._id === branchId)?.name ?? "All branches";
      const filterLines = pdf.splitTextToSize(`Filters: ${selectedBranch}; activity type: ${kind ? kind.replaceAll("_", " ") : "all"}`, 175) as string[];
      pdf.text(filterLines, 14, 55);
      autoTable(pdf, { startY:60 + filterLines.length * 5, head:[["Measure", "Recorded value"]], body:rows });
      pdf.addPage(); pdf.setFontSize(10); pdf.text("Recorded activity (monitoring starts when enabled)", 14, 18);
      autoTable(pdf, { startY:24, head:[["Date (Ghana)", "Activity", "Customer / reference", "Amount"]], body:events.map(e => [dateTime(e.occurredAt), e.description, [e.customerName, e.transactionId].filter(Boolean).join(" / "), e.amountGhs === undefined ? "" : money(e.amountGhs)]) });
      pdf.addPage(); pdf.setFontSize(10); pdf.text("Attributed business records (may overlap activity log)", 14, 18);
      autoTable(pdf, { startY:24, head:[["Date (Ghana)", "Record", "Customer / reference", "Amount"]], body:historical.map(e => [dateTime(e.occurredAt), e.type, [e.customerName, e.transactionId].filter(Boolean).join(" / "), e.amountGhs === undefined ? "" : money(e.amountGhs)]) });
      pdf.addPage(); pdf.text(pdf.splitTextToSize(`${report.unallocated} payment records lack reliable component allocations. ${report.unknownBranch} older records lack a branch and are excluded from branch-filtered results. Customer records cannot be filtered by historical branch and their dates can reflect imports. The business-record section can overlap with the activity log; it is not a second set of transactions. Edits, deletions and sign-ins are recorded from feature activation. Financial totals reflect current business records.`, 180), 14, 18);
      pdf.save(`staff-activity-${start}-${end}.pdf`);
    } catch (error) { setPdfError(error instanceof Error ? error.message : "Could not create report."); }
    finally { setPdfBusy(false); }
  };
  function preset(value: string) { const now = new Date(); const today = day(now); if (value === "today") { setStart(today); setEnd(today); } else if (value === "yesterday") { const d = day(new Date(now.getTime() - 86400_000)); setStart(d); setEnd(d); } else if (value === "week") { setStart(day(new Date(now.getTime() - 6 * 86400_000))); setEnd(today); } else if (value === "month") { setStart(`${today.slice(0, 7)}-01`); setEnd(today); } else if (value === "previous") { const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)); setStart(day(first)); setEnd(day(last)); } }
  return <div className="space-y-4"><div className="flex flex-wrap items-end gap-3"><label className="text-sm">Period<select className="block rounded border bg-background p-2" defaultValue="" onChange={e => preset(e.target.value)}><option value="">Custom dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="week">Last 7 days</option><option value="month">This month</option><option value="previous">Last month</option></select></label><label className="text-sm">From<Input type="date" value={start} onChange={e => setStart(e.target.value)}/></label><label className="text-sm">To<Input type="date" value={end} onChange={e => setEnd(e.target.value)}/></label><label className="text-sm">Branch<select className="block rounded border bg-background p-2" value={branchId} onChange={e => setBranchId(e.target.value)}><option value="">All branches</option>{branches.map(b => <option key={b._id} value={b._id}>{b.name}</option>)}</select></label><label className="text-sm">Activity type<select className="block rounded border bg-background p-2" value={kind} onChange={e => setKind(e.target.value)}><option value="">All activities</option>{[["password_login", "Password sign-in"], ["logout", "Sign-out"], ["fuel_issued", "Fuel issued"], ["payment_recorded", "Repayment"], ["customer_registered", "Customer registered"], ["customer_updated", "Customer updated"], ["transaction_adjusted", "Transaction adjusted"], ["record_corrected", "Record corrected"], ["record_deleted", "Record deleted"], ["bulk_deleted", "Bulk clearing"], ["cash_count", "Cash count"], ["eod_submitted", "End-of-day report"], ["complaint_registered", "Complaint registered"], ["complaint_resolved", "Complaint resolved"]].map(([v, label]) => <option value={v} key={v}>{label}</option>)}</select></label><Button variant="outline" disabled={!report?.complete || pdfBusy} onClick={exportPdf}>{pdfBusy ? "Preparing PDF…" : "Download PDF"}</Button><Button variant="outline" onClick={() => window.print()}>Print</Button></div>
    {pdfError && <p role="alert" className="text-destructive">{pdfError}</p>}
    {!valid ? <p role="alert">Choose a period of up to 366 days.</p> : !report ? <p>Loading report…</p> : !report.complete ? <p role="alert">This period exceeds the report limit. Select a shorter period.</p> : <><div className="grid grid-cols-2 gap-3 lg:grid-cols-3">{rows.map(([label, value]) => <Card key={label}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="font-bold">{value}</p></CardContent></Card>)}</div><p className="text-xs text-muted-foreground">{report.unallocated} payments have missing component allocations. {report.unknownBranch} historical credits or payments lack a recorded branch and are excluded from a branch-filtered report. Customer record dates may reflect imports. Sign-in history begins when monitoring is activated.</p></>}
    <Button variant="outline" onClick={() => setCompare(!compare)}>{compare ? "Hide comparison" : "Compare staff"}</Button>{compare && valid && (users.length > 50 ? <p>Comparison supports up to 50 accounts. Narrowing by user is required for larger teams.</p> : <Card><CardHeader><CardTitle>Staff comparison</CardTitle></CardHeader><CardContent><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">User / assigned branch</th><th className="p-2">Credits</th><th className="p-2">Fuel issued</th><th className="p-2">Repayments</th><th className="p-2">Payments</th></tr></thead><tbody>{users.map(u => <ComparisonRow key={u._id} user={u} branchNames={branchNames} start={startMs} end={endMs} branchId={branchId}/>)}</tbody></table></div><p className="mt-2 text-xs text-muted-foreground">Branch filters exclude historical records without a recorded branch. Use an individual report to inspect gaps.</p></CardContent></Card>)}
    <Card><CardHeader><CardTitle>Recorded activity</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-xs text-muted-foreground">Events begin when this monitoring feature is activated; existing financial totals above use current business records. Date, branch and type filters apply to the timeline.</p>{activity.status === "LoadingFirstPage" && <p role="status">Loading recorded activity…</p>}{activity.status === "Exhausted" && activity.results.length === 0 && <p>No recorded activity matches these filters.</p>}{activity.results.map(e => <div key={e._id} className="rounded border p-3 text-sm"><strong>{e.description}</strong><div>{dateTime(e.occurredAt)}{e.amountGhs !== undefined ? ` · ${money(e.amountGhs)}` : ""}{e.branchId ? ` · ${branches.find(b => b._id === e.branchId)?.name ?? "Unknown branch"}` : ""}</div>{e.customerName && <div>Customer: {e.customerName}</div>}{e.details && <details><summary>Details</summary><pre className="whitespace-pre-wrap break-words text-xs">{e.details}</pre></details>}{e.transactionId && <Link className="text-primary underline" to={`/credits/${e.transactionId}`}>View transaction</Link>}{e.driverId && !e.transactionId && <Link className="text-primary underline" to={`/drivers/${e.driverId}`}>View customer</Link>}</div>)}{activity.status === "CanLoadMore" && <Button variant="outline" onClick={() => activity.loadMore(25)}>Load more</Button>}</CardContent></Card>
    {valid && <HistoricalRecords userId={user._id} start={startMs} end={endMs} branchId={branchId} branches={branches}/>}
  </div>;
}

function HistoricalRecords({ userId, start, end, branchId, branches }: { userId: Id<"users">; start:number; end:number; branchId:string; branches:{ _id:Id<"branches">; name:string }[] }) {
  const [source, setSource] = useState<"credits" | "payments" | "customers">("credits");
  const records = usePaginatedQuery(api.team.historicalRecords, { userId, start, end, source, branchId:branchId ? branchId as Id<"branches"> : undefined }, { initialNumItems:25 });
  return <Card><CardHeader><CardTitle>Business records attributed to this user</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-xs text-muted-foreground">These existing business records include dates before monitoring was enabled. They may also appear in the activity log above; they are not additional transactions. Customer record dates may reflect imports. Branch-filtered results exclude records with no recorded branch, and customer history cannot be filtered by historical branch.</p>
    <label className="block text-sm">Record type<select className="mt-1 block rounded border bg-background p-2" value={source} onChange={e => setSource(e.target.value as typeof source)}><option value="credits">Fuel credits</option><option value="payments">Repayments</option><option value="customers">Customer records</option></select></label>
    {source === "customers" && branchId ? <p>Historical customer branch is unavailable. Choose all branches to view customer records.</p> : <>{records.results.map(row => <div key={row.id} className="rounded border p-3 text-sm"><strong>{row.type}</strong><div>{dateTime(row.occurredAt)}{row.amountGhs !== undefined ? ` · ${money(row.amountGhs)}` : ""} · {row.branchId ? branches.find(b => b._id === row.branchId)?.name ?? "Unknown branch" : "Historical branch not recorded"}</div>{row.customerName && <div>Customer: {row.customerName}</div>}{row.transactionId ? <Link className="text-primary underline" to={`/credits/${row.transactionId}`}>View transaction</Link> : <Link className="text-primary underline" to={`/drivers/${row.driverId}`}>View customer</Link>}</div>)}{records.status === "LoadingFirstPage" && <p>Loading business records…</p>}{records.status === "Exhausted" && records.results.length === 0 && <p>No attributed records for this selection.</p>}{records.status === "CanLoadMore" && <Button variant="outline" onClick={() => records.loadMore(25)}>Load more</Button>}</>}
  </CardContent></Card>;
}

function ComparisonRow({ user, branchNames, start, end, branchId }: { user: TeamUser; branchNames: (u: TeamUser) => string; start: number; end: number; branchId: string }) {
  const report = useQuery(api.team.report, { userId:user._id, start, end, branchId:branchId ? branchId as Id<"branches"> : undefined });
  return <tr className="border-t"><td className="p-2">{user.name || user.email || "Unnamed"}<div className="text-xs text-muted-foreground">{branchNames(user)}</div></td>{!report ? <td colSpan={4} className="p-2">Loading…</td> : !report.complete ? <td colSpan={4} className="p-2">Select a shorter period</td> : <><td className="p-2">{report.creditCount}</td><td className="p-2">{money(report.principalIssued)}</td><td className="p-2">{report.paymentCount}</td><td className="p-2">{money(report.totalPayments)}</td></>}</tr>;
}

function Audit({ users }: { users: TeamUser[] }) {
  const accounts = usePaginatedQuery(api.team.accountAudit, {}, { initialNumItems: 25 });
  const events = usePaginatedQuery(api.team.timeline, {}, { initialNumItems: 25 });
  const name = (id: Id<"users">) => users.find(u => u._id === id)?.name || users.find(u => u._id === id)?.email || "Unknown user";
  return <div className="space-y-4"><Card><CardHeader><CardTitle>Account security</CardTitle></CardHeader><CardContent className="space-y-2">{accounts.results.map(log => <div key={log._id} className="rounded border p-3 text-sm"><strong>{log.action.replaceAll("_", " ")}</strong> · {dateTime(log.createdAt)}<div>{name(log.performedBy)} → {name(log.userId)}</div>{log.reason && <div>Reason: {log.reason}</div>}{log.previousEmail && <div>{log.previousEmail} → {log.newEmail}</div>}</div>)}{accounts.status === "CanLoadMore" && <Button variant="outline" onClick={() => accounts.loadMore(25)}>Load more</Button>}</CardContent></Card><Card><CardHeader><CardTitle>Recorded team events</CardTitle></CardHeader><CardContent className="space-y-2">{events.results.map(e => <div key={e._id} className="rounded border p-3 text-sm"><strong>{e.description}</strong> · {dateTime(e.occurredAt)}<div>By {name(e.actorId)}{e.subjectUserId ? ` · ${name(e.subjectUserId)}` : ""}</div>{e.details && <pre className="whitespace-pre-wrap break-words text-xs">{e.details}</pre>}</div>)}{events.status === "CanLoadMore" && <Button variant="outline" onClick={() => events.loadMore(25)}>Load more</Button>}</CardContent></Card></div>;
}
