import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
type Status = "pending" | "verified" | "rejected";
const button = "rounded-lg border px-4 py-2 disabled:opacity-50";
export default function OnlineCustomersPage() {
  const user = useQuery(api.users.getCurrentUserData);
  if (!user) return <p className="p-6">Loading account…</p>;
  if (!["owner", "risk_manager"].includes(user.role)) return <p className="p-6">Admin or Risk Manager access required.</p>;
  return <Inbox />;
}
function Inbox() {
  const [status, setStatus] = useState<Status>("pending"), [selected, setSelected] = useState<Id<"website_members"> | null>(null);
  const notices = useQuery(api.websiteMembers.notifications);
  const markRead = useMutation(api.websiteMembers.readNotification);
  const members = usePaginatedQuery(api.websiteMembers.inbox, { status }, { initialNumItems: 20 });
  function open(id: Id<"website_members">) {
    setSelected(id);
    for (const n of notices ?? []) if (n.memberId === id && !n.readAt) void markRead({ notificationId: n._id }).catch(() => { /* Remains unread and can be retried. */ });
  }
  return <section className="p-4 md:p-8 space-y-5 max-w-5xl mx-auto">
    <h1 className="text-2xl font-bold">Online Customers</h1>
    <p>Verify customer identity and link their existing branch customer record before allowing online fuel requests.</p>
    <h2 className="font-semibold">Notifications ({notices?.filter(n => !n.readAt).length ?? 0} unread, latest 100)</h2>
    <div className="grid gap-2">{notices?.filter(n => !n.readAt).map(n => <button key={n._id} className={button + " text-left"} onClick={() => open(n.memberId)}>{n.kind === "registration" ? "New online customer needs verification" : "Verified customer has requested fuel"} · {new Date(n.createdAt).toLocaleString("en-GH")}</button>)}</div>
    <div className="flex gap-2 flex-wrap">{(["pending", "verified", "rejected"] as Status[]).map(s => <button className={button} aria-pressed={status === s} key={s} onClick={() => { setStatus(s); setSelected(null); }}>{s.toUpperCase()}</button>)}</div>
    <div className="grid md:grid-cols-2 gap-3">{members.results.map(m => <button className={button + " text-left"} key={m._id} onClick={() => open(m._id)}><b>{m.fullName}</b><p>{m.phone} · {m.vehicleNumber}</p></button>)}</div>
    {members.status === "LoadingFirstPage" ? <p>Loading…</p> : !members.results.length ? <p>No {status} customers.</p> : null}
    {members.status === "CanLoadMore" && <button className={button} onClick={() => members.loadMore(20)}>Load more customers</button>}
    {selected && <Details key={selected} memberId={selected} />}
  </section>;
}
function Details({ memberId }: { memberId: Id<"website_members"> }) {
  const member = useQuery(api.websiteMembers.details, { memberId });
  const review = useMutation(api.websiteMembers.review);
  const [driver, setDriver] = useState(""), [note, setNote] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false);
  const drivers = usePaginatedQuery(api.drivers.listDrivers, member?.branchId ? { branchId: member.branchId } : "skip", { initialNumItems: 50 });
  async function decide(status: "verified" | "rejected") {
    setBusy(true); setMessage("");
    try { await review({ memberId, status, note, ...(status === "verified" ? { driverId: driver as Id<"drivers"> } : {}) }); setMessage("Verification decision saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save decision."); }
    finally { setBusy(false); }
  }
  if (!member) return <p>Loading customer details…</p>;
  return <article className="rounded-xl border p-5 space-y-4">
    <h2 className="font-bold text-xl">{member.fullName} · {member.status.toUpperCase()}</h2>
    <p>{member.phone} · {member.vehicleType} · {member.vehicleNumber}</p><p>{member.location} · {member.gpsAddress || `${member.gpsLatitude}, ${member.gpsLongitude}`}</p>
    {member.selfieUrl && <img src={member.selfieUrl} alt="Customer verification selfie" className="w-48 rounded-lg" />}
    {member.status === "pending" && <>
      <Link to="/drivers/new" className="underline">Register customer in the Fuel App first if no matching record exists</Link>
      <label className="block">Matching branch customer<select className="block w-full border p-2 rounded bg-background" value={driver} onChange={e => setDriver(e.target.value)}><option value="">Select customer after identity checks</option>{drivers.results.map(d => <option value={d._id} key={d._id}>{d.fullName} · {d.phone} · {d.vehiclePlate}</option>)}</select></label>
      {drivers.status === "CanLoadMore" && <button className={button} onClick={() => drivers.loadMore(50)}>Load more branch customers</button>}
      <label className="block">Verification note<textarea className="block w-full border rounded p-2 bg-background" value={note} onChange={e => setNote(e.target.value)} maxLength={500} /></label>
      <div className="flex flex-wrap gap-2"><button className={button} disabled={busy || !driver || !note.trim()} onClick={() => void decide("verified")}>Verify customer</button><button className={button} disabled={busy || !note.trim()} onClick={() => void decide("rejected")}>Reject registration</button></div>
    </>}
    <p role="status">{message}</p><h3 className="font-semibold">Verification history (latest 50)</h3>{member.reviews.map(r => <p key={r._id}>{r.status} · {r.note} · {new Date(r.occurredAt).toLocaleString("en-GH")}</p>)}
    <h3 className="font-semibold">Online fuel requests (latest 20)</h3>{member.requests.map(r => <FuelRequest key={r._id} id={r._id} amount={r.amountGhs} status={r.status} credits={member.credits} />)}
    <Link to="/credits" className="underline">Open existing fuel credit operations</Link>
  </article>;
}

function FuelRequest({ id, amount, status, credits }: { id: Id<"website_fuel_requests">; amount: number; status: string; credits: { id: Id<"transactions">; amount: number; issuedAt: string }[] }) {
  const complete = useMutation(api.websiteMembers.completeFuelRequest);
  const [credit, setCredit] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  async function save(next: "fulfilled" | "rejected") {
    setBusy(true);
    try { await complete({ requestId: id, status: next, note, ...(next === "fulfilled" ? { transactionId: credit as Id<"transactions"> } : {}) }); setMessage("Request status saved."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save request."); }
    finally { setBusy(false); }
  }
  return <div className="border rounded p-3 space-y-2"><b>GH₵ {amount.toFixed(2)} · {status}</b>{status === "pending" && <>
    <p>Issue fuel through the existing credit page first, then link its credit record here.</p>
    <label className="block">Issued credit<select className="block border rounded p-2 bg-background" value={credit} onChange={e => setCredit(e.target.value)}><option value="">Select matching issued credit</option>{credits.map(c => <option key={c.id} value={c.id}>GH₵ {c.amount.toFixed(2)} · {c.issuedAt}</option>)}</select></label>
    <label className="block">Processing note<input className="block w-full border p-2 bg-background" value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></label>
    <div className="flex gap-2"><button className={button} disabled={busy || !note.trim() || !credit} onClick={() => void save("fulfilled")}>Mark fulfilled</button><button className={button} disabled={busy || !note.trim()} onClick={() => void save("rejected")}>Reject request</button></div>
  </>}<p role="status">{message}</p></div>;
}
