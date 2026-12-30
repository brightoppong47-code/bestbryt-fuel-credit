import { useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Link, useNavigate } from "react-router-dom";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TicketCheck } from "lucide-react";
type TokenDetails = NonNullable<FunctionReturnType<typeof api.websiteMembers.lookupFuelToken>>;
const money = (value: number) => value.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export default function FuelRequestTokensPage() {
  const user = useQuery(api.users.getCurrentUserData);
  if (!user) return <p className="p-6">Loading account…</p>;
  if (user.role !== "owner" && user.role !== "branch_secretary") return <p className="p-6">Admin or branch secretary access required.</p>;
  return <TokenLookup />;
}
function TokenLookup() {
  const [input, setInput] = useState(""), [token, setToken] = useState("");
  const result = useQuery(api.websiteMembers.lookupFuelToken, token ? { token } : "skip");
  return <section className="p-4 md:p-8 space-y-5 max-w-3xl mx-auto pb-12">
    <div><h1 className="text-2xl font-bold flex items-center gap-2"><TicketCheck />Fuel Request Tokens</h1><p className="text-muted-foreground mt-2">Enter the online customer's token to review their details before issuing fuel.</p></div>
    <Card><CardContent className="pt-5"><form className="space-y-3" onSubmit={e => { e.preventDefault(); setToken(input.trim()); }}>
      <Label htmlFor="fuel-request-token">Customer fuel request token</Label>
      <Input id="fuel-request-token" value={input} onChange={e => setInput(e.target.value.toUpperCase())} placeholder="BBV-XXXX-XXXX-XXXX-XXXX" maxLength={64} autoComplete="off" required className="font-mono text-lg" />
      <Button type="submit" disabled={!input.trim()}>Check token</Button>
    </form></CardContent></Card>
    {token && result === undefined && <p role="status">Checking token…</p>}
    {token && result === null && <p role="alert" className="border rounded-xl p-4 text-destructive">Token not found or unavailable in your assigned branch. Check the customer's token and try again.</p>}
    {token && result && <CustomerDetails key={result.requestId} details={result} />}
  </section>;
}
function CustomerDetails({ details: d }: { details: TokenDetails }) {
  const navigate = useNavigate();
  const balance = useQuery(api.transactions.getDriverBalance, { driverId: d.customer.id });
  const [reviewed, setReviewed] = useState(false);
  return <div className="space-y-4">
    <Card><CardHeader><CardTitle className="flex justify-between gap-3 flex-wrap"><span>{d.customer.fullName}</span><span className="text-primary">GH₵ {money(d.amountGhs)}</span></CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="font-mono break-all">{d.token}</p><p className="font-semibold">{d.status === "fulfilled" ? "USED — fuel already issued" : d.status.toUpperCase()}</p>
        <dl className="grid sm:grid-cols-2 gap-4 text-sm">
          <Item label="Customer account" value={d.customer.accountNumber} /><Item label="Phone" value={d.customer.phone} />
          <Item label="Branch" value={d.branch.name} /><Item label="Customer status" value={d.customer.isActive ? "Active" : "Inactive"} />
          <Item label="Vehicle" value={`${d.customer.vehicleType} · ${d.customer.vehiclePlate}`} /><Item label="Ghana Card number" value={d.customer.ghanaCardNumber} />
          <Item label="Registered address" value={d.customer.address} /><Item label="Requested at" value={new Date(d.createdAt).toLocaleString("en-GH")} />
          <Item label="Outstanding balance" value={balance ? `GH₵ ${money(balance.totalOwed)}` : "Loading…"} /><Item label="Overdue credits" value={balance ? String(balance.overdueCount) : "Loading…"} />
        </dl>
      </CardContent>
    </Card>
    <Card><CardHeader><CardTitle>Online registration and verification</CardTitle></CardHeader><CardContent className="space-y-4">
      {d.selfieUrl && <img src={d.selfieUrl} alt="Customer verification selfie" className="w-40 rounded-lg" />}
      <dl className="grid sm:grid-cols-2 gap-4 text-sm">
        <Item label="Online name" value={d.registration.fullName} /><Item label="Online vehicle number" value={d.registration.vehicleNumber} />
        <Item label="Operating area" value={d.registration.location} /><Item label="Verification status" value={d.registration.status} />
        <Item label="GPS code" value={d.registration.gpsAddress} /><Item label="Captured coordinates" value={d.registration.gpsLatitude !== undefined && d.registration.gpsLongitude !== undefined ? `${d.registration.gpsLatitude}, ${d.registration.gpsLongitude}` : undefined} />
        <Item label="GPS accuracy" value={d.registration.gpsAccuracy !== undefined ? `${Math.round(d.registration.gpsAccuracy)} m` : undefined} />
        <Item label="Verified by" value={d.registration.reviewerName} /><Item label="Verification note" value={d.registration.reviewNote} />
        <Item label="Verification date" value={d.registration.reviewedAt ? new Date(d.registration.reviewedAt).toLocaleString("en-GH") : undefined} />
      </dl>
    </CardContent></Card>
    {d.canIssue ? <Card><CardContent className="pt-5 space-y-4">
      <label className="flex gap-3 items-start"><input type="checkbox" className="mt-1" checked={reviewed} onChange={e => setReviewed(e.target.checked)} /><span>I have reviewed the customer, branch and requested amount.</span></label>
      <p className="text-sm text-muted-foreground">Continue to confirm interest collection and issue this exact fuel amount. The token is used once when the credit is saved.</p>
      <Button disabled={!reviewed} onClick={() => navigate("/credits/new", { state: { websiteFuelToken: d.token } })}>Continue to fuel issue</Button>
    </CardContent></Card> : <div className="rounded-xl border p-4 space-y-2" role="status">
      <p>{d.status === "fulfilled" ? "This token has already been used. It cannot create another fuel credit." : d.status === "rejected" ? "This fuel request was rejected." : "Customer verification, active status or branch details need review before fuel can be issued."}</p>
      {d.reviewNote && <p>{d.reviewNote}</p>}{d.transactionId && <Link className="underline" to={`/credits/${d.transactionId}`}>View issued fuel credit</Link>}
    </div>}
  </div>;
}
function Item({ label, value }: { label: string; value?: string }) { return <div><dt className="text-muted-foreground">{label}</dt><dd className="font-medium break-words">{value || "Not provided"}</dd></div>; }
