import { ghanaSmsPhone, type SmsSubmission } from "./mnotifySms";
function settings() {
  return { key: process.env.MNOTIFY_API_KEY?.trim(), sender: (process.env.MNOTIFY_OTP_SENDER_ID || process.env.MNOTIFY_SENDER_ID)?.trim() };
}
function safeCode(value: unknown) { return /^\d{3,6}$/.test(String(value)) ? String(value) : "unavailable"; }
export async function submitMnotifyOtp(to: string, code: string): Promise<SmsSubmission> {
  const { key, sender } = settings();
  if (!key || !sender || sender.length > 11) return { success: false, status: "failed", error: "SMS sign-in needs a configured, approved OTP sender." };
  if (!/^\d{6}$/.test(code)) return { success: false, status: "failed", error: "Invalid sign-in code format." };
  let phone: string; try { phone = ghanaSmsPhone(to); } catch { return { success: false, status: "failed", error: "Invalid Ghana mobile number." }; }
  try {
    const url = new URL("https://api.mnotify.com/api/send/otp"); url.searchParams.set("key", key);
    const response = await fetch(url, { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipient: phone, sender, code }), signal: AbortSignal.timeout(20000) });
    const result = await response.json();
    if (response.ok && result.status === "success" && String(result.code) === "2000" && Number(result.summary?.total_sent) === 1 && Number(result.summary?.total_rejected ?? 0) === 0) return { success: true, status: "submitted", sid: typeof result.summary?._id === "string" ? result.summary._id : undefined };
    const diagnostic = `BMS response code ${safeCode(result?.code)} (HTTP ${response.status}).`;
    if (response.status >= 500) return { success: false, status: "unknown", error: `${diagnostic} Check provider campaign history before another attempt.` };
    if (response.status === 402) return { success: false, status: "failed", error: `${diagnostic} SMS balance needs attention.` };
    if (response.status === 422) return { success: false, status: "failed", error: `${diagnostic} Check approval of the OTP sender.` };
    return { success: false, status: result.status === "error" || result.status === "failed" || (response.status >= 400 && response.status < 500) ? "failed" : "unknown", error: diagnostic };
  } catch { return { success: false, status: "unknown", error: "SMS provider acceptance could not be confirmed. Check provider campaign history before another attempt." }; }
}
// Read-only provider checks. Never return credentials, message text or recipients.
export async function inspectMnotifyOtp() {
  const { key, sender } = settings();
  if (!key || !sender) return { keyConfigured: Boolean(key), senderConfigured: Boolean(sender) };
  async function read(path: string, body?: object) {
    try {
      const url = new URL("https://api.mnotify.com/api/" + path); url.searchParams.set("key", key!);
      const response = await fetch(url, { method: body ? "POST" : "GET", redirect: "error", headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
      const data = await response.json();
      return { http: response.status, data };
    } catch { return { http: 0, data: null }; }
  }
  const [balance, senderStatus] = await Promise.all([read("balance/sms"), read("senderid/status", { sender_name: sender })]);
  const status = String(senderStatus.data?.summary?.status ?? "").toLowerCase();
  const amount = Number(balance.data?.balance);
  return {
    keyConfigured: true, senderConfigured: true, senderName: sender,
    balanceHttp: balance.http, balanceCode: safeCode(balance.data?.code),
    balanceConfirmed: balance.data?.status === "success" && Number.isFinite(amount),
    smsBalance: balance.data?.status === "success" && Number.isFinite(amount) ? amount : null,
    senderHttp: senderStatus.http, senderCode: safeCode(senderStatus.data?.code),
    senderStatus: ["approved", "pending", "rejected"].includes(status) ? status : "unknown",
    otpSender: senderStatus.data?.summary?.is_otp === true || senderStatus.data?.summary?.is_otp === 1 || senderStatus.data?.summary?.is_otp === "1",
  };
}
