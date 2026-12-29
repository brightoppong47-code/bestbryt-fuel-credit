import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireOwner } from "./helpers";

const fields = {
  fullName: v.string(), phone: v.string(), businessName: v.string(),
  vehicleType: v.string(), vehicleNumber: v.string(), location: v.string(),
  gpsAddress: v.string(), gpsLatitude: v.optional(v.number()),
  gpsLongitude: v.optional(v.number()), gpsAccuracy: v.optional(v.number()),
  creditAmount: v.number(), fuelFrequency: v.string(), notes: v.string(),
};
const statusValidator = v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected"));
function fail(message: string): never { throw new ConvexError(message); }
function text(value: string, label: string, max: number, required = false) {
  const clean = value.trim();
  if ((required && !clean) || clean.length > max) fail(`Enter a valid ${label}.`);
  return clean;
}
function checkDuplicate(existing: { payloadHash: string; reference: string } | null, hash: string) {
  if (existing && existing.payloadHash !== hash) fail("This submission changed. Please start a new application attempt.");
  return existing ? { reference: existing.reference } : null;
}

export const existingSubmission = internalQuery({
  args: { requestId: v.string(), payloadHash: v.string() },
  handler: async (ctx, args): Promise<{ reference: string } | null> => {
    const row = await ctx.db.query("website_applications").withIndex("by_request", q => q.eq("requestId", args.requestId)).unique();
    return checkDuplicate(row, args.payloadHash);
  },
});

export const commitSubmission = internalMutation({
  args: { ...fields, requestId: v.string(), payloadHash: v.string(), selfieStorageId: v.id("_storage") },
  handler: async (ctx, args): Promise<{ reference: string; keptPhoto: boolean }> => {
    const existing = await ctx.db.query("website_applications").withIndex("by_request", q => q.eq("requestId", args.requestId)).unique();
    const duplicate = checkDuplicate(existing, args.payloadHash);
    if (duplicate) return { ...duplicate, keptPhoto: false };
    const now = Date.now();
    const recent = await ctx.db.query("website_applications").withIndex("by_phone_time", q => q.eq("phone", args.phone).gte("submittedAt", now - 86_400_000)).take(3);
    if (recent.length >= 3) fail("You have already submitted requests today. Please contact our team for help.");
    const id = await ctx.db.insert("website_applications", {
      ...args, reference: "", status: "pending", submittedAt: now, consentAt: now,
    });
    const reference = `BBV-WEB-${id}`;
    await ctx.db.patch("website_applications", id, { reference });
    return { reference, keptPhoto: true };
  },
});

// Only intake is public. No public customer, ledger, photo, or review endpoint exists.
export const submit = action({
  args: { ...fields, requestId: v.string(), selfieDataUrl: v.string(), consent: v.boolean(), verificationConsent: v.boolean(), companyWebsite: v.optional(v.string()) },
  handler: async (ctx, args): Promise<{ reference: string }> => {
    if (process.env.WEBSITE_MEMBERS_ENABLED === "true") fail("Please sign in with an SMS code and complete customer verification before requesting fuel online.");
    if (process.env.WEBSITE_APPLICATIONS_ENABLED !== "true") fail("Online applications are not available yet. Please contact our team.");
    if (args.companyWebsite || !args.consent || !args.verificationConsent) fail("Please confirm the application and verification consent.");
    if (!/^[a-f0-9-]{36}$/i.test(args.requestId)) fail("Please refresh the page and try again.");
    let phone = args.phone.replace(/[\s()+.-]/g, "");
    if (/^0\d{9}$/.test(phone)) phone = "233" + phone.slice(1);
    if (!/^233\d{9}$/.test(phone)) fail("Enter a valid Ghana phone number.");
    const lat = args.gpsLatitude, lng = args.gpsLongitude;
    if ((lat === undefined) !== (lng === undefined) ||
      (lat !== undefined && (!Number.isFinite(lat) || Math.abs(lat) > 90)) ||
      (lng !== undefined && (!Number.isFinite(lng) || Math.abs(lng) > 180)) ||
      (args.gpsAccuracy !== undefined && (!Number.isFinite(args.gpsAccuracy) || args.gpsAccuracy < 0))) fail("Capture a valid location or enter your digital address.");
    const gpsAddress = text(args.gpsAddress, "digital address", 120);
    if (!gpsAddress && lat === undefined) fail("Enter your digital address or capture your GPS location.");
    if (!Number.isFinite(args.creditAmount) || args.creditAmount <= 0 || args.creditAmount > 1_000_000 || Math.abs(args.creditAmount * 100 - Math.round(args.creditAmount * 100)) > 0.000001) fail("Enter a valid fuel amount with at most two decimal places.");
    const data = {
      fullName: text(args.fullName, "full name", 100, true), phone,
      businessName: text(args.businessName, "business name", 120),
      vehicleType: text(args.vehicleType, "vehicle type", 50, true),
      vehicleNumber: text(args.vehicleNumber, "vehicle registration", 30, true).toUpperCase(),
      location: text(args.location, "operating area", 100, true), gpsAddress,
      ...(lat === undefined ? {} : { gpsLatitude: lat, gpsLongitude: lng }),
      ...(args.gpsAccuracy === undefined ? {} : { gpsAccuracy: args.gpsAccuracy }),
      creditAmount: args.creditAmount, fuelFrequency: text(args.fuelFrequency, "fuel frequency", 50),
      notes: text(args.notes, "note", 500),
    };
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(args.selfieDataUrl);
    if (!match || match[2].length > 280000 || match[2].length % 4 !== 0) fail("Take a clear selfie smaller than 200 KB.");
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0)); }
    catch { return fail("Take a valid selfie photo."); }
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    const png = [137,80,78,71,13,10,26,10].every((n, i) => bytes[i] === n);
    const webp = String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    if (bytes.length < 16 || bytes.length > 200000 || !(match[1] === "image/jpeg" ? jpeg : match[1] === "image/png" ? png : webp)) fail("Take a valid selfie photo smaller than 200 KB.");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify({ ...data, selfie: args.selfieDataUrl })));
    const payloadHash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
    const request = { requestId: args.requestId, payloadHash };
    const existing = await ctx.runQuery(internal.websiteApplications.existingSubmission, request);
    if (existing) return existing;
    const photoId = await ctx.storage.store(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: match[1] }));
    try {
      const result = await ctx.runMutation(internal.websiteApplications.commitSubmission, { ...data, ...request, selfieStorageId: photoId });
      if (!result.keptPhoto) await ctx.storage.delete(photoId);
      return { reference: result.reference };
    } catch (error) {
      // If the mutation committed but its acknowledgement was lost, preserve its photo.
      const committed = await ctx.runQuery(internal.websiteApplications.existingSubmission, request);
      if (committed) return committed;
      await ctx.storage.delete(photoId);
      throw error;
    }
  },
});

export const list = query({
  args: { paginationOpts: paginationOptsValidator, status: statusValidator },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    const result = await ctx.db.query("website_applications").withIndex("by_status_time", q => q.eq("status", args.status)).order("desc").paginate({ ...args.paginationOpts, numItems: Math.min(50, args.paginationOpts.numItems) });
    return { ...result, page: result.page.map(row => ({
      _id: row._id, reference: row.reference, fullName: row.fullName, phone: row.phone,
      vehicleNumber: row.vehicleNumber, location: row.location, creditAmount: row.creditAmount,
      submittedAt: row.submittedAt, status: row.status,
    })) };
  },
});

export const details = query({
  args: { applicationId: v.id("website_applications") },
  handler: async (ctx, args) => {
    await requireOwner(ctx);
    const row = await ctx.db.get("website_applications", args.applicationId);
    if (!row) fail("Application not found.");
    const { requestId: _request, payloadHash: _hash, selfieStorageId, ...publicFields } = row;
    void _request; void _hash;
    const events = await ctx.db.query("website_application_events").withIndex("by_application", q => q.eq("applicationId", row._id)).order("desc").take(100);
    return { ...publicFields, selfieUrl: await ctx.storage.getUrl(selfieStorageId), events };
  },
});

export const review = mutation({
  args: { applicationId: v.id("website_applications"), expectedStatus: statusValidator, status: statusValidator, note: v.string() },
  handler: async (ctx, args) => {
    const owner = await requireOwner(ctx);
    const row = await ctx.db.get("website_applications", args.applicationId);
    if (!row) fail("Application not found.");
    if (row.status !== args.expectedStatus) fail("This application has changed. Refresh and review the latest status.");
    if (row.status === args.status) return;
    const note = text(args.note, "review note", 500, true);
    const now = Date.now();
    await ctx.db.insert("website_application_events", { applicationId: row._id, actorId: owner._id, previousStatus: row.status, status: args.status, note, occurredAt: now });
    await ctx.db.patch("website_applications", row._id, { status: args.status, reviewedBy: owner._id, reviewedAt: now, reviewNote: note });
    // Approval does not register a driver, issue fuel, or create a trading request.
  },
});
