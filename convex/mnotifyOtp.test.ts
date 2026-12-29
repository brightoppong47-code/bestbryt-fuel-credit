import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inspectMnotifyOtp, submitMnotifyOtp } from "./lib/mnotifyOtp";
beforeEach(() => { vi.stubEnv("MNOTIFY_API_KEY", "test-secret"); vi.stubEnv("MNOTIFY_SENDER_ID", "BESTBRYT"); vi.stubEnv("MNOTIFY_OTP_SENDER_ID", "BESTBRYTOTP"); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
it("uses the dedicated OTP endpoint with a separate sender without altering normal SMS", async () => {
  const send = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: "success", code: "2000", summary: { total_sent: 1, total_rejected: 0, _id: "otp-campaign" } }) }); vi.stubGlobal("fetch", send);
  expect(await submitMnotifyOtp("+233541234567", "123456")).toMatchObject({ status: "submitted", success: true });
  const [url, options] = send.mock.calls[0]; expect(url.pathname).toBe("/api/send/otp");
  expect(JSON.parse(options.body)).toEqual({ recipient: "0541234567", sender: "BESTBRYTOTP", code: "123456" });
  expect(send).toHaveBeenCalledTimes(1);
});
it.each([402, 422, 500])("classifies provider HTTP %s without leaking its message, key or code", async status => {
  const send = vi.fn().mockResolvedValue({ ok: false, status, json: async () => ({ status: "error", code: "4000", message: "key=test-secret OTP=123456" }) }); vi.stubGlobal("fetch", send);
  const result = await submitMnotifyOtp("0541234567", "123456");
  expect(result.status).toBe(status === 500 ? "unknown" : "failed"); expect(JSON.stringify(result)).not.toMatch(/test-secret|123456/); expect(send).toHaveBeenCalledTimes(1);
});
it("keeps network uncertainty unconfirmed and does not retry", async () => {
  const send = vi.fn().mockRejectedValue(new Error("key=test-secret")); vi.stubGlobal("fetch", send);
  expect((await submitMnotifyOtp("0541234567", "123456")).status).toBe("unknown"); expect(send).toHaveBeenCalledTimes(1);
});
it("checks balance and OTP sender status without sending messages or returning raw provider data", async () => {
  const fetcher = vi.fn().mockImplementation(async url => ({ status: 200, json: async () => url.pathname.includes("balance") ? { status: "success", balance: "12", bonus: 3, message: "test-secret" } : { status: "success", code: "2000", summary: { status: "Approved", is_otp: false } } })); vi.stubGlobal("fetch", fetcher);
  const result = await inspectMnotifyOtp();
  expect(result).toMatchObject({ smsBalance: 12, senderStatus: "approved", otpSender: false });
  expect(JSON.stringify(result)).not.toContain("test-secret"); expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.map(c => c[0].pathname).sort()).toEqual(["/api/balance/sms", "/api/senderid/status"]);
});
