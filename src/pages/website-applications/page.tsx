import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";

type Status = "pending" | "approved" | "rejected";
const button = "rounded-lg border px-4 py-2 text-base disabled:opacity-50";

export default function WebsiteApplicationsPage() {
  const user = useQuery(api.users.getCurrentUserData);
  if (!user) return <p className="p-6">Loading account…</p>;
  if (user.role !== "owner") return <p className="p-6">Admin access required.</p>;
  return <ApplicationInbox />;
}

function ApplicationInbox() {
  const [filter, setFilter] = useState<Status>("pending");
  const [selected, setSelected] = useState<Id<"website_applications"> | null>(null);
  const { results, status, loadMore } = usePaginatedQuery(api.websiteApplications.list, { status: filter }, { initialNumItems: 20 });
  return <section className="p-4 md:p-8 space-y-6 max-w-6xl mx-auto">
    <header><h1 className="text-2xl font-bold">Website Applications</h1><p className="mt-2 text-muted-foreground">Review fuel requests submitted through bestbrytventures.com.</p></header>
    <p className="rounded-lg border p-4">Approval records your review. Complete identity checks and use the existing customer registration and fuel credit pages before issuing fuel.</p>
    <div className="flex flex-wrap gap-2" aria-label="Application status">
      {(["pending", "approved", "rejected"] as Status[]).map(value => <button key={value} className={button + (filter === value ? " bg-primary text-primary-foreground" : "")} aria-pressed={filter === value} onClick={() => { setFilter(value); setSelected(null); }}>{value[0].toUpperCase() + value.slice(1)}</button>)}
    </div>
    {status === "LoadingFirstPage" ? <p>Loading applications…</p> : !results.length ? <p>No {filter} applications.</p> : <div className="grid gap-3 md:grid-cols-2">{results.map(row => <button className="rounded-xl border p-4 text-left hover:bg-muted" key={row._id} onClick={() => setSelected(row._id)}>
      <strong className="text-lg">{row.fullName}</strong><p>{row.phone} · {row.vehicleNumber}</p><p>{row.location} · GH₵ {row.creditAmount.toFixed(2)}</p><small>{new Date(row.submittedAt).toLocaleString("en-GH")}</small>
    </button>)}</div>}
    {status === "CanLoadMore" || status === "LoadingMore" ? <button className={button} disabled={status === "LoadingMore"} onClick={() => loadMore(20)}>Load more</button> : null}
    {selected && <ApplicationDetails key={selected} applicationId={selected} onClose={() => setSelected(null)} />}
  </section>;
}

function ApplicationDetails({ applicationId, onClose }: { applicationId: Id<"website_applications">; onClose: () => void }) {
  const data = useQuery(api.websiteApplications.details, { applicationId });
  const review = useMutation(api.websiteApplications.review);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function changeStatus(status: Status) {
    if (!data || !note.trim()) { setMessage("Enter a review note first."); return; }
    setBusy(true); setMessage("");
    try { await review({ applicationId, expectedStatus: data.status, status, note: note.trim() }); setNote(""); setMessage("Review saved successfully."); }
    catch (error) { setMessage(error instanceof Error ? error.message : "Could not save review. Please try again."); }
    finally { setBusy(false); }
  }
  return <article className="rounded-xl border p-5 space-y-4" aria-label="Application details">
    <div className="flex justify-between gap-4"><h2 className="font-bold text-xl">Application details</h2><button className={button} onClick={onClose}>Close</button></div>
    {!data ? <p>Loading details…</p> : <>
      <p className="break-all text-sm">{data.reference} · <b>{data.status.toUpperCase()}</b></p>
      <dl className="grid gap-3 md:grid-cols-2">{[
        ["Name", data.fullName], ["Phone", data.phone], ["Vehicle", `${data.vehicleType} · ${data.vehicleNumber}`],
        ["Operating area", data.location], ["Business", data.businessName || "—"], ["Requested amount", `GH₵ ${data.creditAmount.toFixed(2)}`],
        ["Digital address", data.gpsAddress || "—"], ["GPS", data.gpsLatitude === undefined ? "Not captured" : `${data.gpsLatitude}, ${data.gpsLongitude} (accuracy ${data.gpsAccuracy ?? "unknown"} m)`],
        ["Frequency", data.fuelFrequency || "—"], ["Applicant note", data.notes || "—"],
      ].map(([label, value]) => <div key={label}><dt className="text-sm text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>)}</dl>
      {data.selfieUrl ? <img className="rounded-lg w-48 max-w-full" src={data.selfieUrl} alt="Applicant verification selfie" referrerPolicy="no-referrer" /> : <p>Selfie is unavailable.</p>}
      <p className="text-sm">Consent received: {new Date(data.consentAt).toLocaleString("en-GH")}</p>
      <label className="block">Review note<textarea className="mt-2 w-full rounded-lg border bg-background p-3" maxLength={500} rows={3} value={note} onChange={e => setNote(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">{(["approved", "rejected", "pending"] as Status[]).filter(s => s !== data.status).map(s => <button key={s} className={button} disabled={busy || !note.trim()} onClick={() => void changeStatus(s)}>{s === "approved" ? "Approve request" : s === "rejected" ? "Reject request" : "Return to pending"}</button>)}</div>
      <p role="status">{message}</p>
      {data.status === "approved" && <Link className="inline-block underline font-semibold" to="/drivers/new">Open customer registration</Link>}
      <h3 className="font-semibold">Review history</h3>
      {data.events.length ? <ol className="space-y-2">{data.events.map(event => <li key={event._id} className="rounded-lg bg-muted p-3"><b>{event.previousStatus} → {event.status}</b><p>{event.note}</p><small>{new Date(event.occurredAt).toLocaleString("en-GH")}</small></li>)}</ol> : <p>No reviews yet.</p>}
    </>}
  </article>;
}
