import { useState } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "@/convex/_generated/api.js";
import type { Id } from "@/convex/_generated/dataModel.d.ts";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select.tsx";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ConvexError } from "convex/values";

import { assignmentError, type TeamRole as Role } from "./teamAssignment";

const ROLE_LABELS: Record<Role, string> = {
  owner: "Admin / Owner",
  staff: "Staff",
  branch_secretary: "Branch Secretary",
  risk_manager: "Risk Manager",
  financial_officer: "Financial Officer",
};

function BranchZonePicker({branches,selected,onChange,disabled=false}:{branches?:{_id:Id<"branches">;name:string;isActive:boolean}[];selected:string[];onChange:(ids:string[])=>void;disabled?:boolean}) {
 return <fieldset className="space-y-2" disabled={disabled}><legend className="text-sm font-medium">Assigned branches / zone</legend><p className="text-xs text-muted-foreground">Select the branches this risk manager can access.</p><div className="max-h-40 overflow-y-auto space-y-2 rounded-md border p-3">{branches?.filter(b=>b.isActive || selected.includes(b._id)).map(b=><label key={b._id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(b._id)} onChange={e=>onChange(e.target.checked?[...selected,b._id]:selected.filter(id=>id!==b._id))}/>{b.name}{!b.isActive && " (inactive — remove to save)"}</label>)}</div></fieldset>;
}

// ─── Assign Role (existing users) ────────────────────────────────────────────

export function AssignRoleDialog({
  userId, currentRole, currentBranchId, currentBranchIds, userName, open, onClose,
}: {
  userId: Id<"users">; currentRole: Role; currentBranchIds?: Id<"branches">[]; currentBranchId?: Id<"branches">; userName: string; open: boolean; onClose: () => void;
}) {
  const updateRole = useMutation(api.users.updateUserRole);
  const branches = useQuery(api.branches.listBranches);
  const [selectedRole, setSelectedRole] = useState<Role>(currentRole);
  const [selectedBranch, setSelectedBranch] = useState<string>(currentBranchId ?? "none");
  const [zone,setZone]=useState<string[]>(currentBranchIds ?? (currentBranchId ? [currentBranchId] : []));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const invalidAssignment = assignmentError(selectedRole, selectedBranch, zone, branches);

  const handleSave = async () => {
    if (loading) return;
    if (invalidAssignment) { setError(invalidAssignment); return; }
    setError("");
    setLoading(true);
    try {
      await updateRole({
        userId,
        role: selectedRole,
        branchIds:selectedRole === "risk_manager" ? zone as Id<"branches">[] : undefined,
        branchId: (selectedRole === "staff" || selectedRole === "branch_secretary") && selectedBranch !== "none"
          ? selectedBranch as Id<"branches">
          : undefined,
      });
      toast.success(`${userName}'s role updated to ${ROLE_LABELS[selectedRole]}`);
      onClose();
    } catch (err) {
      setError(err instanceof ConvexError ? (typeof err.data === "string" ? err.data : String((err.data as { message?: string }).message ?? "Failed to update role.")) : "Failed to update role. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const unchanged = selectedRole === currentRole &&
    (["owner","financial_officer"].includes(selectedRole) || (selectedRole === "risk_manager" ? JSON.stringify([...zone].sort()) === JSON.stringify([...(currentBranchIds ?? (currentBranchId ? [currentBranchId] : []))].sort()) : selectedBranch === (currentBranchId ?? "none")));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !loading) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>Change Role — {userName}</DialogTitle></DialogHeader>
        <div className="space-y-4 mt-2">
          <div className="space-y-1.5">
            <Label htmlFor="assigned-role">Role</Label>
            <Select disabled={loading} value={selectedRole} onValueChange={(v) => setSelectedRole(v as Role)}>
              <SelectTrigger id="assigned-role"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.entries(ROLE_LABELS) as [Role, string][]).map(([r, l]) => (
                  <SelectItem key={r} value={r}>{l}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedRole === "risk_manager" && <BranchZonePicker branches={branches} selected={zone} onChange={setZone} disabled={loading} />}
          {(selectedRole !== "owner" && selectedRole !== "financial_officer" && selectedRole !== "risk_manager") && (
            <div className="space-y-1.5">
              <Label htmlFor="assigned-branch">Assigned Branch *</Label>
              <Select disabled={loading} value={selectedBranch} onValueChange={setSelectedBranch}>
                <SelectTrigger id="assigned-branch"><SelectValue placeholder="Select a branch..." /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— No branch —</SelectItem>
                  {branches?.filter(b => b.isActive || b._id === currentBranchId).map((b) => (
                    <SelectItem key={b._id} value={b._id}>{b.name} ({b.code}){!b.isActive ? " — inactive" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">This user can only view and record customer data in the selected branch.</p>
            </div>
          )}
          <RoleHint role={selectedRole} />
          {invalidAssignment && <p className="text-sm text-muted-foreground">{invalidAssignment}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter className="mt-2">
          <Button type="button" variant="secondary" disabled={loading} onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={loading || unchanged || !!invalidAssignment} className="gap-2">
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            Save Role
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Create User (invite) ─────────────────────────────────────────────────────

export function CreateUserDialog({ open, onClose, initial }: { open: boolean; onClose: () => void; initial?: {email:string;name?:string;role:Role} }) {
  const createUser=useAction(api.accountAdmin.createUser);
  const branches=useQuery(api.branches.listBranches);
  const settings=useQuery(api.appSettings.getAppSettings);
  const [name,setName]=useState(initial?.name ?? "");
  const [email,setEmail]=useState(initial?.email ?? "");
  const [role,setRole]=useState<"staff"|"branch_secretary"|"risk_manager"|"financial_officer">(initial?.role && initial.role!=="owner" ? initial.role : "staff");
  const [branchId,setBranchId]=useState("");const [zone,setZone]=useState<string[]>([]);const [password,setPassword]=useState("");
  const [loading,setLoading]=useState(false);const [done,setDone]=useState(false);const [error,setError]=useState("");
  const close=()=>{if(loading)return;setPassword("");onClose();};
  const invalidAssignment=assignmentError(role,branchId,zone,branches);
  const invalidForm=!name.trim() || !email.trim() || password.length<12 || password.length>128 || !!invalidAssignment || !settings?.accountCreationEnabled;
  return <Dialog open={open} onOpenChange={o=>{if(!o&&!loading)close();}}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>Create User Account</DialogTitle></DialogHeader>
    {done ? <div className="space-y-4 py-4"><p className="font-medium">Account created for {email}.</p><p className="text-sm text-muted-foreground">Share the app link and the password you entered privately with this user. They can sign in using the email and password form. Their role and branch are already assigned.</p><Button onClick={close}>Done</Button></div>
    : <form className="space-y-4 mt-2" onSubmit={async e=>{
      e.preventDefault();if(loading)return;if(invalidForm){setError(invalidAssignment || "Complete the required account details before saving.");return;}setLoading(true);setError("");
      try {await createUser({email:email.trim().toLowerCase(),name:name.trim(),password,role,branchId:role === "financial_officer" ? undefined : (role === "risk_manager" ? zone[0] : branchId) as Id<"branches">,branchIds:role === "risk_manager" ? zone as Id<"branches">[] : undefined});setPassword("");setDone(true);}
      catch(err){setError(err instanceof Error ? err.message : "Could not create account");}finally{setLoading(false);}
    }}>
      {!settings?.accountCreationEnabled && <p role="alert" className="text-sm text-muted-foreground">Account creation requires the backend authentication update to be activated first.</p>}
      <div className="space-y-1"><Label htmlFor="new-user-name">Full name</Label><Input id="new-user-name" value={name} onChange={e=>setName(e.target.value)} required disabled={loading}/></div>
      <div className="space-y-1"><Label htmlFor="new-user-email">Email</Label><Input id="new-user-email" type="email" autoComplete="off" value={email} onChange={e=>setEmail(e.target.value)} required disabled={loading}/></div>
      <div className="space-y-1"><Label htmlFor="new-user-password">Initial password</Label><Input id="new-user-password" type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)} required disabled={loading}/><p className="text-xs text-muted-foreground">12–128 characters. Share it privately; the app will not show it again.</p></div>
      <div className="space-y-1"><Label htmlFor="new-user-role">Role</Label><select id="new-user-role" className="w-full rounded-md border bg-background p-2" value={role} onChange={e=>setRole(e.target.value as typeof role)} disabled={loading}>{["staff","branch_secretary","risk_manager","financial_officer"].map(r=><option key={r} value={r}>{ROLE_LABELS[r as Role]}</option>)}</select></div>
      {role === "financial_officer" ? <p className="text-sm">Financial access across all branches.</p> : role === "risk_manager" ? <BranchZonePicker branches={branches} selected={zone} onChange={setZone} disabled={loading}/> : <div className="space-y-1"><Label htmlFor="new-user-branch">Assigned branch</Label><select id="new-user-branch" className="w-full rounded-md border bg-background p-2" value={branchId} onChange={e=>setBranchId(e.target.value)} required disabled={loading}><option value="">Choose branch</option>{branches?.filter(b=>b.isActive).map(b=><option key={b._id} value={b._id}>{b.name}</option>)}</select></div>}
      <RoleHint role={role}/>{invalidAssignment&&<p className="text-sm text-muted-foreground">{invalidAssignment}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button type="button" variant="secondary" disabled={loading} onClick={close}>Cancel</Button><Button disabled={loading||invalidForm}>{loading?"Creating…":"Create account"}</Button></DialogFooter>
    </form>}
  </DialogContent></Dialog>;
}

function RoleHint({ role }: { role: Role }) {
  const hints: Record<Role, string> = {
    owner: "Full access — manage branches, team roles, all data and reports.",
    staff: "View and register customers, issue fuel credits, record payments and view reports in their assigned branch only.",
    branch_secretary: "Register drivers, issue fuel credits, record payments.",
    financial_officer: "Review finances across all branches, verify payments and handovers, record cash counts and make audited debt adjustments. No user or business settings access.",
    risk_manager: "Follow up customers 3+ days overdue, register customers and report vehicle faults or other complaints across assigned branches.",
  };
  return (
    <p className="text-xs text-muted-foreground rounded-lg bg-muted px-3 py-2 leading-relaxed">
      {hints[role]}
    </p>
  );
}

