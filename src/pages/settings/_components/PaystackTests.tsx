import { useState } from "react";
import { useAction, useQuery } from "convex/react";
import { useSearchParams } from "react-router-dom";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PaystackTests() {
  const readiness = useQuery(api.paystackTests.readiness);
  const recent = useQuery(api.paystackTests.recent);
  const start = useAction(api.paystackTests.start), check = useAction(api.paystackTests.check);
  const [params] = useSearchParams();
  const returnedReference = params.get("reference");
  const [email, setEmail] = useState("");
  const [amount, setAmount] = useState("1.00");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const ready = readiness?.enabled && readiness.configured;
  const newRequest = () => setRequestId(crypto.randomUUID());
  async function begin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !ready) return;
    setBusy(true); setMessage("Preparing a sandbox checkout…");
    try {
      const result = await start({ requestId, email: email.trim(), amountGhs: Number(amount) });
      if (result.checkoutUrl) {
        const url = new URL(result.checkoutUrl);
        if (url.origin !== "https://checkout.paystack.com" || url.username || url.password) throw new Error("Unexpected checkout address.");
        window.location.assign(url.href);
      } else setMessage("This test was already started. Check its status below. If it has no checkout link, use Start a new test.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not start test checkout. Check its status before retrying."); }
    finally { setBusy(false); }
  }
  async function verify(reference: string) {
    if (busy || !ready) return;
    setBusy(true); setMessage("Checking directly with Paystack…");
    try {
      const result = await check({ reference });
      setMessage(result.status === "success" ? "Sandbox payment confirmed. This is a test only: no customer debt, repayment, receipt or trading balance was changed." : result.status === "failed" ? "The sandbox payment was not successful. No balance was changed." : "The test is still awaiting confirmation. Wait at least ten seconds before checking again.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not confirm this test. No balance was changed."); }
    finally { setBusy(false); }
  }
  return <Card><CardHeader><CardTitle>Paystack checkout testing</CardTitle></CardHeader><CardContent className="space-y-5">
    <div className="rounded-lg border border-amber-500 bg-amber-50 p-4 text-slate-900 space-y-2">
      <p className="font-bold">TEST MODE — no real money or customer repayments</p>
      <p>Only administrators can use this page. Successful sandbox checkouts do not reduce debts, create receipts, or affect Smart Trading. Public customer payments remain unavailable.</p>
    </div>
    {readiness === undefined ? <p>Checking configuration…</p> : !ready ? <p role="status">Testing is not configured. The server needs PAYSTACK_TEST_SECRET_KEY and PAYSTACK_TEST_ENABLED. Enter the key only in Convex environment variables; this page never collects it. Live keys are rejected.</p> : <p>Paystack test connection configured. Complete checkout using Paystack’s test payment options.</p>}
    {returnedReference && /^BBV-TEST-[a-f0-9]{32}$/.test(returnedReference) && <div className="rounded-lg border p-3 space-y-2"><p className="break-all">Returned from checkout: {returnedReference}</p><p>Returning to this page does not confirm payment.</p><Button disabled={busy || !ready} onClick={() => void verify(returnedReference)}>Check returned test</Button></div>}
    <form onSubmit={event => void begin(event)} className="space-y-3 max-w-lg">
      <div className="space-y-1"><Label htmlFor="test-paystack-email">Your email for test checkout</Label><Input id="test-paystack-email" type="email" required maxLength={254} autoComplete="email" value={email} disabled={busy} onChange={e => { setEmail(e.target.value); newRequest(); }} /></div>
      <div className="space-y-1"><Label htmlFor="test-paystack-amount">Test amount (GH₵)</Label><Input id="test-paystack-amount" type="number" required min="1" max="1000" step="0.01" value={amount} disabled={busy} onChange={e => { setAmount(e.target.value); newRequest(); }} /></div>
      <p className="text-sm text-muted-foreground">Your email and test amount will be sent to Paystack. Use its sandbox payment details; do not enter real MoMo PINs here.</p>
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy || !ready}>{busy ? "Please wait…" : "Start test checkout"}</Button><Button type="button" variant="secondary" disabled={busy || !ready} onClick={() => { newRequest(); setMessage("Ready to start a separate sandbox test."); }}>Start a new test</Button></div>
    </form>
    <p role="status" aria-live="polite" className="whitespace-pre-wrap break-words">{message}</p>
    <div className="space-y-3"><h3 className="font-semibold">Recent sandbox tests</h3>{recent?.length === 0 && <p>No test checkouts yet.</p>}{recent?.map(row => <div key={row.reference} className="rounded-lg border p-3 space-y-2">
      <p className="font-semibold">GH₵ {row.amountGhs.toFixed(2)} · {row.status === "success" ? "Test confirmed" : row.status === "failed" ? "Test unsuccessful" : "Awaiting test confirmation"}</p>
      <p className="break-all text-sm">{row.reference}</p>
      <p className="text-sm">{new Date(row.createdAt).toLocaleString("en-GH", { timeZone: "Africa/Accra" })} GMT</p>
      <Button variant="secondary" disabled={busy || !ready || row.status === "success"} onClick={() => void verify(row.reference)}>Check test status</Button>
    </div>)}</div>
  </CardContent></Card>;
}
