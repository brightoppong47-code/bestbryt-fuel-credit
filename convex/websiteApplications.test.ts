import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "./schema";
import { modules } from "./test.setup";
import { api } from "./_generated/api";
import { asPasswordUser } from "./testAuth.helper";

afterEach(() => vi.unstubAllEnvs());
const selfieDataUrl = "data:image/jpeg;base64," + btoa(String.fromCharCode(255, 216, 255, ...Array(30).fill(0)));
const request = (overrides = {}) => ({
  requestId: crypto.randomUUID(), fullName: "  Kojo Driver  ", phone: "054 123 4567", businessName: "",
  vehicleType: "Taxi", vehicleNumber: "gw 1234-26", location: "Swedru", gpsAddress: "GA-123-4567",
  creditAmount: 200, fuelFrequency: "Daily", notes: "", selfieDataUrl,
  consent: true, verificationConsent: true, ...overrides,
});
async function fixture() {
  vi.stubEnv("WEBSITE_APPLICATIONS_ENABLED", "true");
  const t = convexTest(schema, modules);
  await t.run(async ctx => {
    await ctx.db.insert("users", { role: "owner", tokenIdentifier: "owner" });
    await ctx.db.insert("users", { role: "staff", tokenIdentifier: "staff" });
  });
  return { t, owner: await asPasswordUser(t, "owner"), staff: await asPasswordUser(t, "staff") };
}

it("stores a normalized pending request and photo without creating customers or money movements", async () => {
  const { t } = await fixture();
  const result = await t.action(api.websiteApplications.submit, request());
  expect(Object.keys(result)).toEqual(["reference"]);
  await t.run(async ctx => {
    const rows = await ctx.db.query("website_applications").collect();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ fullName: "Kojo Driver", phone: "233541234567", vehicleNumber: "GW 1234-26", status: "pending", creditAmount: 200, reference: result.reference });
    expect(await ctx.storage.get(rows[0].selfieStorageId)).not.toBeNull();
    for (const table of ["drivers", "transactions", "payments", "smart_trading_requests"] as const) expect(await ctx.db.query(table).collect()).toEqual([]);
  });
});

it("keeps applications disabled until explicitly activated", async () => {
  const { t } = await fixture();
  vi.stubEnv("WEBSITE_APPLICATIONS_ENABLED", "false");
  await expect(t.action(api.websiteApplications.submit, request())).rejects.toThrow("not available yet");
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toEqual([]);
});

it.each([
  { consent: false }, { verificationConsent: false }, { companyWebsite: "spam" },
  { creditAmount: -1 }, { creditAmount: 1.234 }, { creditAmount: 1000001 },
  { phone: "123" }, { fullName: " " }, { fullName: "x".repeat(101) },
  { gpsAddress: "", gpsLatitude: 91, gpsLongitude: 0 }, { gpsAddress: "" },
  { gpsLatitude: 0 }, { selfieDataUrl: "data:image/jpeg;base64," + btoa("not a photo at all") },
  { requestId: "reused-key" },
])("rejects invalid application input %#", async bad => {
  const { t } = await fixture();
  await expect(t.action(api.websiteApplications.submit, request(bad))).rejects.toThrow();
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toEqual([]);
});

it("retries the same request once and rejects conflicting payload reuse", async () => {
  const { t } = await fixture();
  const payload = request();
  const first = await t.action(api.websiteApplications.submit, payload);
  expect(await t.action(api.websiteApplications.submit, payload)).toEqual(first);
  await expect(t.action(api.websiteApplications.submit, { ...payload, creditAmount: 500 })).rejects.toThrow("submission changed");
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toHaveLength(1);
});

it("deduplicates simultaneous submissions atomically", async () => {
  const { t } = await fixture();
  const payload = request();
  const results = await Promise.all([t.action(api.websiteApplications.submit, payload), t.action(api.websiteApplications.submit, payload)]);
  expect(results[0]).toEqual(results[1]);
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toHaveLength(1);
  expect(await t.run(ctx => ctx.db.system.query("_storage").collect())).toHaveLength(1);
});

it("bounds submissions per normalized phone and cleans up a refused photo", async () => {
  const { t } = await fixture();
  for (let i = 0; i < 3; i++) await t.action(api.websiteApplications.submit, request());
  await expect(t.action(api.websiteApplications.submit, request({ phone: "+233541234567" }))).rejects.toThrow("already submitted");
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toHaveLength(3);
  expect(await t.run(ctx => ctx.db.system.query("_storage").collect())).toHaveLength(3);
});

it("restricts personal records, photos and decisions to the owner", async () => {
  const { t, owner, staff } = await fixture();
  await t.action(api.websiteApplications.submit, request());
  const row = (await t.run(ctx => ctx.db.query("website_applications").collect()))[0];
  const args = { paginationOpts: { cursor: null, numItems: 20 }, status: "pending" as const };
  await expect(t.query(api.websiteApplications.list, args)).rejects.toThrow();
  await expect(staff.query(api.websiteApplications.list, args)).rejects.toThrow();
  await expect(staff.query(api.websiteApplications.details, { applicationId: row._id })).rejects.toThrow();
  await expect(staff.mutation(api.websiteApplications.review, { applicationId: row._id, expectedStatus: "pending", status: "approved", note: "Verified" })).rejects.toThrow();
  const list = await owner.query(api.websiteApplications.list, args);
  expect(list.page).toHaveLength(1);
  expect(list.page[0]).not.toHaveProperty("payloadHash");
  expect(list.page[0]).not.toHaveProperty("selfieStorageId");
  const details = await owner.query(api.websiteApplications.details, { applicationId: row._id });
  expect(details.selfieUrl).toBeTruthy();
  expect(details).not.toHaveProperty("requestId");
});

it("records review history, rejects stale decisions and creates no financial records", async () => {
  const { t, owner } = await fixture();
  await t.action(api.websiteApplications.submit, request());
  const applicationId = (await t.run(ctx => ctx.db.query("website_applications").collect()))[0]._id;
  await owner.mutation(api.websiteApplications.review, { applicationId, expectedStatus: "pending", status: "approved", note: "Reviewed identity" });
  await expect(owner.mutation(api.websiteApplications.review, { applicationId, expectedStatus: "pending", status: "rejected", note: "Stale tab" })).rejects.toThrow("has changed");
  const details = await owner.query(api.websiteApplications.details, { applicationId });
  expect(details.status).toBe("approved"); expect(details.events).toHaveLength(1);
  expect(details.events[0]).toMatchObject({ previousStatus: "pending", status: "approved", note: "Reviewed identity" });
  await expect(owner.mutation(api.websiteApplications.review, { applicationId, expectedStatus: "approved", status: "rejected", note: " " })).rejects.toThrow("review note");
  for (const table of ["drivers", "transactions", "payments", "smart_trading_requests"] as const) expect(await t.run(ctx => ctx.db.query(table).collect())).toEqual([]);
});

it("includes website records in Full Backup and refuses older backups that would omit them", async () => {
  const { t, owner } = await fixture();
  const old = await owner.query(api.backups.download, {});
  delete old.data.website_applications; delete old.data.website_application_events;
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(old) });
  await t.action(api.websiteApplications.submit, request());
  await expect(owner.mutation(api.backups.restore, { backupJson: JSON.stringify(old) })).rejects.toThrow("predates");
  const backup = await owner.query(api.backups.download, {});
  expect(backup.data.website_applications).toHaveLength(1);
  await owner.mutation(api.backups.restore, { backupJson: JSON.stringify(backup) });
  expect(await t.run(ctx => ctx.db.query("website_applications").collect())).toHaveLength(1);
});
