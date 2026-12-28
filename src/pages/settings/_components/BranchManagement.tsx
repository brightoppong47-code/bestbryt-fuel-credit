import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import { api } from "@/convex/_generated/api.js";
import type { Doc } from "@/convex/_generated/dataModel.d.ts";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { toast } from "sonner";

import { assignedBranchesFor } from "./teamAssignment";

type Branch = Doc<"branches">;
const message = (error: unknown) => {
  if (error instanceof ConvexError) return typeof error.data === "string" ? error.data : String((error.data as {message?: string}).message ?? "Could not save the branch.");
  return "Could not save the branch. Please try again.";
};

export function BranchManagement() {
  const current = useQuery(api.users.getCurrentUserData);
  if (current === undefined) return <Skeleton className="h-40 w-full" />;
  if (current?.role !== "owner") return <p role="alert">Administrator access required.</p>;
  return <BranchDirectory />;
}

function BranchDirectory() {
  const branches = useQuery(api.branches.listBranches);
  const users = useQuery(api.team.listUsers, {});
  const update = useMutation(api.branches.updateBranch);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [editing, setEditing] = useState<Branch | "new" | null>(null);
  const [changing, setChanging] = useState<Branch | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const matches = branches?.filter(b => [b.name,b.code,b.location ?? ""].join(" ").toLowerCase().includes(search.trim().toLowerCase()) && (status === "all" || (status === "active") === b.isActive))
    .sort((a,b) => a.name.localeCompare(b.name));
  const assigned = (branch: Branch) => users?.filter(u => u.role !== "owner" && u.role !== "financial_officer" && assignedBranchesFor(u).includes(branch._id)).length;
  async function confirmStatus() {
    if (!changing || busy) return;
    setBusy(true); setError("");
    try {
      await update({branchId:changing._id,isActive:!changing.isActive});
      toast.success(changing.isActive ? "Branch marked inactive." : "Branch activated.");
      setChanging(null);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  return <section className="space-y-5" aria-label="Branch management">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-2xl font-bold">Branches</h2><p className="text-muted-foreground">Manage branch details and check assigned team members.</p></div><Button onClick={() => setEditing("new")}>Add Branch</Button></div>
    <div className="grid gap-3 sm:grid-cols-3">{[["Total branches",branches?.length],["Active",branches?.filter(b=>b.isActive).length],["Inactive",branches?.filter(b=>!b.isActive).length]].map(([label,count]) => <Card key={String(label)}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="text-2xl font-bold">{count ?? "…"}</p></CardContent></Card>)}</div>
    <div className="grid gap-3 sm:grid-cols-[1fr_220px]"><Input aria-label="Search branches" placeholder="Search name, code or location" value={search} onChange={e=>setSearch(e.target.value)}/><select aria-label="Filter branch status" className="rounded-md border bg-background p-2" value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All statuses</option><option value="active">Active branches</option><option value="inactive">Inactive branches</option></select></div>
    {branches === undefined ? <Skeleton className="h-48 w-full"/> : !matches?.length ? <p role="status" className="rounded-lg border p-6">{branches.length ? "No branches match these filters." : "No branches yet. Add your first branch to assign staff."}</p> :
    <div className="grid gap-4 lg:grid-cols-2">{matches.map(branch => <Card key={branch._id}><CardHeader><div className="flex items-start justify-between gap-3"><CardTitle className="break-words text-lg">{branch.name}</CardTitle><Badge variant={branch.isActive ? "default" : "secondary"}>{branch.isActive ? "Active" : "Inactive"}</Badge></div></CardHeader><CardContent className="space-y-3"><p className="text-sm text-muted-foreground break-words">{branch.location || "No location added"}</p><dl className="space-y-2 text-sm"><div className="flex flex-wrap justify-between gap-2"><dt>Branch code</dt><dd className="font-mono font-semibold">{branch.code}</dd></div><div className="flex flex-wrap justify-between gap-2"><dt>Account prefix</dt><dd className="font-mono">BBV-{branch.code}-</dd></div><div className="flex flex-wrap justify-between gap-2"><dt>Assigned team members</dt><dd>{assigned(branch) ?? "Loading…"}</dd></div></dl><p className="text-xs text-muted-foreground">Admin and Financial Officer have all-branch access and are excluded from this assignment count. Assigned suspended accounts remain included.</p><div className="flex flex-wrap gap-2"><Button asChild variant="outline"><Link to={"/settings?tab=team&branch="+encodeURIComponent(branch._id)}>View branch users</Link></Button><Button variant="outline" onClick={()=>setEditing(branch)}>Edit branch</Button><Button variant="outline" onClick={()=>{setChanging(branch);setError("");}}>{branch.isActive ? "Mark inactive" : "Activate branch"}</Button></div></CardContent></Card>)}</div>}
    {editing && <BranchEditor branch={editing === "new" ? undefined : editing} close={()=>setEditing(null)}/>}
    <Dialog open={!!changing} onOpenChange={open=>{if(!open && !busy)setChanging(null);}}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{changing?.isActive ? "Mark branch inactive" : "Activate branch"}</DialogTitle></DialogHeader><p className="font-medium break-words">{changing?.name}</p><p className="text-sm text-muted-foreground">{changing?.isActive ? "Inactive branches cannot be selected for new user assignments. Existing customers, financial history and staff assignments stay linked. This does not suspend the assigned accounts." : "The branch becomes available for user assignments again."}</p>{error && <p role="alert" className="text-destructive">{error}</p>}<DialogFooter><Button variant="secondary" disabled={busy} onClick={()=>setChanging(null)}>Cancel</Button><Button disabled={busy} onClick={confirmStatus}>{busy ? "Saving…" : "Confirm branch status"}</Button></DialogFooter></DialogContent></Dialog>
  </section>;
}

function BranchEditor({branch,close}:{branch?:Branch;close:()=>void}) {
  const create = useMutation(api.branches.createBranch);
  const update = useMutation(api.branches.updateBranch);
  const [name,setName] = useState(branch?.name ?? "");
  const [code,setCode] = useState(branch?.code ?? "");
  const [location,setLocation] = useState(branch?.location ?? "");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const valid = !!name.trim() && name.trim().length <= 120 && location.trim().length <= 200 && /^[A-Z]{2,5}$/.test(code);
  async function submit(event:React.FormEvent) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);setError("");
    try {
      if (branch) await update({branchId:branch._id,name:name.trim(),location:location.trim()});
      else await create({name:name.trim(),code,location:location.trim() || undefined});
      toast.success(branch ? "Branch updated." : "Branch created.");
      close();
    } catch (e) {setError(message(e));}
    finally {setBusy(false);}
  }
  return <Dialog open onOpenChange={open=>{if(!open && !busy)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{branch ? "Edit branch" : "Add branch"}</DialogTitle></DialogHeader><form className="space-y-4" onSubmit={submit}>
    <div className="space-y-1"><Label htmlFor="branch-name">Branch name</Label><Input id="branch-name" required maxLength={120} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></div>
    <div className="space-y-1"><Label htmlFor="branch-code">Branch code</Label><Input id="branch-code" required maxLength={5} pattern="[A-Z]{2,5}" value={code} disabled={busy || !!branch} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g,""))}/><p className="text-xs text-muted-foreground">{branch ? "The code stays fixed to preserve existing account numbers." : "Use 2–5 letters. Example account: BBV-"+(code || "KMS")+"-000001"}</p></div>
    <div className="space-y-1"><Label htmlFor="branch-location">Location (optional)</Label><Input id="branch-location" maxLength={200} value={location} disabled={busy} onChange={e=>setLocation(e.target.value)}/></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <DialogFooter><Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel</Button><Button type="submit" disabled={busy || !valid}>{busy ? "Saving…" : branch ? "Save branch" : "Create branch"}</Button></DialogFooter>
  </form></DialogContent></Dialog>;
}
