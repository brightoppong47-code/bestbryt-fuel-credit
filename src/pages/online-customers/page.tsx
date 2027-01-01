import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
type Status = "pending" | "verified" | "rejected";
const statusLabel = { verified: "Verified Online Customers", pending: "Pending Registrations", rejected: "Rejected Registrations" };
const button = "rounded-lg border px-4 py-2 disabled:opacity-50";
export default function OnlineCustomersPage() {
  const user = useQuery(api.users.getCurrentUserData);
  if (!user) return <p className="p-6">Loading account…</p>;
  if (!["owner", "risk_manager"].includes(user.role)) return <p className="p-6">Admin or Risk Manager access required.</p>;
  return <Inbox />;
}
function Inbox() {
  const [status, setStatus] = useState<Status>("verified"), [selected, setSelected] = useState<Id<"website_members"> | null>(null);
  const notices = useQuery(api.websiteMembers.notifications);
  const markRead = useMutation(api.websiteMembers.readNotification);
  const members = usePaginatedQuery(api.websiteMembers.inbox, { status }, { initialNumItems: 20 });
  function open(id: Id<"website_members">) {
    setSelected(id);
    for (const n of notices ?? []) if (n.memberId === id && !n.readAt) void markRead({ notificationId: n._id }).catch(() => { /* Remains unread and can be retried. */ });
  }
  return <section className="p-4 md:p-8 space-y-5 max-w-5xl mx-auto">
    <h1 className="text-2xl font-bold">Online Customers</h1>
    <p>Approved website registrations appear here automatically as verified online customers. Open Pending Registrations to review new applications.</p>
    <h2 className="font-semibold">Notifications ({notices?.filter(n => !n.readAt).length ?? 0} unread, latest 100)</h2>
    <div className="grid gap-2">{notices?.filter(n => !n.readAt).map(n => <button key={n._id} className={button + " text-left"} onClick={() => open(n.memberId)}>{n.kind === "registration" ? "New online customer needs verification" : "Verified customer has requested fuel"} · {new Date(n.createdAt).toLocaleString("en-GH")}</button>)}</div>
    <div className="flex gap-2 flex-wrap">{(["verified", "pending", "rejected"] as Status[]).map(s => <button className={button + (status === s ? " bg-primary text-primary-foreground border-primary" : " bg-background")} aria-pressed={status === s} key={s} onClick={() => { setStatus(s); setSelected(null); }}>{statusLabel[s]}</button>)}</div>
    <h2 className="font-semibold text-lg">{statusLabel[status]}</h2>
    <div className="grid md:grid-cols-2 gap-3">{members.results.map(m => <article className="rounded-xl border p-4 space-y-3" key={m._id}>
      <button className="text-left w-full space-y-2" onClick={() => open(m._id)}><b>{m.fullName}</b><span className="block text-sm font-semibold text-primary">{m.status === "verified" ? "Verified Online Customer" : m.status === "pending" ? "Awaiting approval" : "Registration rejected"}</span><span className="block">{m.phone} · {m.vehicleNumber}</span><span className="block text-sm">{m.branchName || "Branch under review"}{m.accountNumber ? ` · ${m.accountNumber}` : ""}</span>
      {m.status === "verified" && m.reviewedAt && <span className="block text-sm text-muted-foreground">Approved {new Date(m.reviewedAt).toLocaleString("en-GH", { timeZone: "Africa/Accra" })}</span>}
      {m.status === "verified" && !m.driverId && <span className="block text-sm text-destructive">Customer link needs review.</span>}
      <span className="block text-sm underline">View online customer details</span>{m.customerActive === false && <span className="block text-sm text-destructive">Inactive customer account</span>}</button>
      {m.driverId && <Link className="block text-sm underline" to={`/drivers/${m.driverId}`}>Open Fuel App customer account</Link>}
    </article>)}</div>
    {members.status === "LoadingFirstPage" ? <p>Loading…</p> : !members.results.length ? <p>{status === "verified" ? "No verified online customers yet. Approve a pending registration to add them here automatically." : `No ${status} registrations.`}</p> : null}
    {members.status === "CanLoadMore" && <button className={button} onClick={() => members.loadMore(20)}>Load more customers</button>}
    {selected && <Details key={selected} memberId={selected} onReviewed={setStatus} />}
  </section>;
}
function Details({ memberId, onReviewed }: { memberId: Id<"website_members">; onReviewed: (status: Status) => void }) {
  const member = useQuery(api.websiteMembers.details, { memberId });
  const review = useMutation(api.websiteMembers.review);
  const [driver, setDriver] = useState(""), [note, setNote] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const drivers = usePaginatedQuery(api.drivers.listDrivers, member?.branchId ? { branchId: member.branchId } : "skip", { initialNumItems: 50 });
  async function decide(status: "verified" | "rejected") {
    setBusy(true); setMessage("");
    try { await review({ memberId, status, note, ...(status === "verified" ? { driverId: driver as Id<"drivers"> } : {}) }); setMessage(status === "verified" ? "Customer approved successfully and added to Verified Online Customers." : "Registration rejected."); onReviewed(status); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save decision."); }
    finally { setBusy(false); }
  }
  if (!member) return <p>Loading customer details…</p>;
  return <article className="rounded-xl border p-5 space-y-4">
    <h2 className="font-bold text-xl">{member.fullName} · {member.status === "verified" ? "Verified Online Customer" : member.status === "pending" ? "Awaiting approval" : "Registration rejected"}</h2>
    <p>{member.phone} · {member.vehicleType} · {member.vehicleNumber}</p><p>{member.location} · {member.gpsAddress || `${member.gpsLatitude}, ${member.gpsLongitude}`}</p>
    {member.selfieUrl && <img src={member.selfieUrl} alt="Customer verification selfie" className="w-48 rounded-lg" />}
    {member.status === "verified" && <div className="rounded-lg border bg-primary/5 p-4 space-y-2"><p className="font-semibold">Verified Online Customer</p><p>This registration is approved. The customer can sign in to view their own history. Fuel requests require an active customer account.</p><p>{member.branchName}</p>{member.linkedCustomer ? <Link className="underline" to={`/drivers/${member.linkedCustomer.id}`}>Open customer account · {member.linkedCustomer.accountNumber}</Link> : <p>Customer link needs review before online fuel requests can be issued.</p>}</div>}
    {member.status === "pending" && <>
      <Link to="/drivers/new" className="underline">Register customer in the Fuel App first if no matching record exists</Link>
      <label className="block">Matching branch customer<select className="block w-full border p-2 rounded bg-background" value={driver} onChange={e => setDriver(e.target.value)}><option value="">Select customer after identity checks</option>{drivers.results.map(d => <option value={d._id} key={d._id}>{d.fullName} · {d.phone} · {d.vehiclePlate}</option>)}</select></label>
      {drivers.status === "CanLoadMore" && <button className={button} onClick={() => drivers.loadMore(50)}>Load more branch customers</button>}
      <label className="block">Verification note<textarea className="block w-full border rounded p-2 bg-background" value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></label>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !driver || !note.trim()} onClick={() => void decide("verified")}>Approve &amp; verify online customer</button><button className={button} disabled={busy || !note.trim()} onClick={() => void decide("rejected")}>Reject registration</button></div>
    </>}
    <p role="status">{message}</p><h3 className="font-semibold">Verification history (latest 50)</h3>{member.reviews.map(r => <p key={r._id}>{r.status} · {r.note} · {new Date(r.occurredAt).toLocaleString("en-GH")}</p>)}
    <h3 className="font-semibold">Online fuel requests (latest 20)</h3>{member.requests.map(r => <FuelRequest key={r._id} id={r._id} amount={r.amountGhs} status={r.status} />)}
    <Link to="/credits" className="underline">Open existing fuel credit operations</Link>
  </article>;
}

function FuelRequest({ id, amount, status }: { id: Id<"website_fuel_requests">; amount: number; status: string }) {
  const complete = useMutation(api.websiteMembers.completeFuelRequest);
  const [note, setNote] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function save(next: "rejected") {
    setBusy(true);
    try { await complete({ requestId: id, status: next, note }); setMessage("Request status saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save request."); }
    finally { setBusy(false); }
  }
  return <div className="border rounded p-3 space-y-2"><b>GH₵ {amount.toFixed(2)} · {status}</b>{status === "pending" && <>
    <p>The customer presents their fuel token. Admin or the assigned branch secretary must review it on the Fuel Request Tokens page and issue fuel there.</p>
    <label className="block">Processing note<input className="block w-full border p-2 bg-background" value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></label>
    <div className="flex gap-2"><button className={button} disabled={busy || !note.trim()} onClick={() => void save("rejected")}>Reject request</button></div>
  </>}<p role="status">{message}</p></div>;
}
