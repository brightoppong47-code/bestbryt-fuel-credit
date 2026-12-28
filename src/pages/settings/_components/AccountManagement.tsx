import { useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api.js";
import type { Id } from "@/convex/_generated/dataModel.d.ts";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";

type Account = { _id: Id<"users">; name?: string; email?: string; role: string; accountDisabled: boolean };
type Operation = "email" | "password" | "status" | "history";

export function ManageAccount({ account, operation, close, accounts }: { account: Account; operation: Operation; close: () => void; accounts: Account[] }) {
  const changeEmail = useMutation(api.staffCredentials.changeEmail);
  const setStatus = useMutation(api.accountAdmin.setAccountStatus);
  const resetPassword = useAction(api.staffPasswordReset.resetPassword);
  const logs = useQuery(api.accountAdmin.listAccountLogs, operation === "history" ? { userId: account._id } : "skip");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const title = operation === "email" ? "Correct login email" : operation === "password" ? "Reset password" : operation === "history" ? "Account history" : account.accountDisabled ? "Reactivate account" : "Suspend account";
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if(busy || !reason.trim())return; setBusy(true); setError("");
    try {
      if (operation === "email") await changeEmail({ userId: account._id, newEmail: value, reason, emailConfirmed: confirmed });
      else if (operation === "password") await resetPassword({ userId: account._id, newPassword: value, reason });
      else if (operation === "status") await setStatus({ userId: account._id, disabled: !account.accountDisabled, reason });
      setValue(""); setDone(true);
    } catch (e) { setError(e instanceof Error ? e.message : "The account could not be updated."); }
    finally { setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto"><DialogHeader><DialogTitle>{title}: {account.name || account.email || "Staff member"}</DialogTitle></DialogHeader>
    {operation === "history" ? <div className="space-y-3 max-h-96 overflow-y-auto">{logs === undefined ? <p>Loading history…</p> : logs.length === 0 ? <p>No account activity recorded.</p> : logs.map(log => <div key={log._id} className="rounded border p-3 text-sm"><p className="font-medium">{log.action.replaceAll("_", " ")}</p><p>{new Date(log.createdAt).toLocaleString()}</p><p>By {accounts.find(a => a._id === log.performedBy)?.name || accounts.find(a => a._id === log.performedBy)?.email || "Administrator"}</p><p>{log.reason}</p>{log.previousEmail && <p>{log.previousEmail} → {log.newEmail}</p>}</div>)}<Button type="button" variant="secondary" onClick={close}>Close</Button></div>
    : done ? <div className="space-y-3"><p>Account updated. Existing sessions have been signed out when applicable.</p><Button type="button" onClick={close}>Done</Button></div>
    : <form onSubmit={submit}><fieldset className="space-y-4" disabled={busy}>
      <p className="text-sm text-muted-foreground">{operation === "status" ? "This changes sign-in access and signs out existing sessions." : "This signs out existing sessions. Share any new credentials privately."}</p>
      {operation === "email" && <><div><Label htmlFor="correct-email">New email</Label><Input id="correct-email" type="email" value={value} onChange={e => setValue(e.target.value)} required maxLength={254}/></div><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> I confirmed this email belongs to the staff member.</label></>}
      {operation === "password" && <div><Label htmlFor="reset-password">New password</Label><Input id="reset-password" type="password" autoComplete="new-password" value={value} onChange={e => setValue(e.target.value)} minLength={12} maxLength={128} required/><p className="text-xs text-muted-foreground">Use 12–128 characters.</p></div>}
      <div><Label htmlFor="account-reason">Reason</Label><Input id="account-reason" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} required/></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy || !reason.trim() || (operation === "email" && !confirmed)}>{busy ? "Saving…" : title}</Button></div>
    </fieldset></form>}
  </DialogContent></Dialog>;
}

export function AccountManagement() {
  const accounts = useQuery(api.accountAdmin.listAccounts, {});
  const [selected, setSelected] = useState<{account: Account; operation: Operation} | null>(null);
  return <Card><CardHeader><CardTitle className="text-base">Account access</CardTitle></CardHeader><CardContent className="space-y-3">
    <p className="text-sm text-muted-foreground">Manage staff sign-in access and review account activity. Historical records remain linked to each person.</p>
    {accounts === undefined ? <p>Loading accounts…</p> : accounts.filter(account => account.role !== "owner").map(account => <div key={account._id} className="rounded-lg border p-3 space-y-2"><div><p className="font-medium text-sm">{account.name || account.email || "Staff member"}</p><p className="text-xs text-muted-foreground">{account.email || "No email"} · {account.accountDisabled ? "Suspended" : "Not suspended"}</p></div><div className="flex flex-wrap gap-2">{([["email", "Correct email"], ["password", "Reset password"], ["status", account.accountDisabled ? "Reactivate" : "Suspend"], ["history", "History"]] as [Operation, string][]).map(([operation, label]) => <Button key={operation} size="sm" variant="secondary" onClick={() => setSelected({ account, operation })}>{label}</Button>)}</div></div>)}
    {selected && <ManageAccount account={selected.account} operation={selected.operation} accounts={accounts ?? []} close={() => setSelected(null)}/>}
  </CardContent></Card>;
}
