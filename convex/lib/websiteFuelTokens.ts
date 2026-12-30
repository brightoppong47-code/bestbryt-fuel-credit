import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { canAccessBranch } from "../helpers";
import { ghanaSmsPhone } from "./mnotifySms";

export function assertFuelTokenIssuer(user: Doc<"users">) {
  if (user.role !== "owner" && user.role !== "branch_secretary") throw new ConvexError("Only admin or the assigned branch secretary can confirm online fuel tokens.");
}
export function normalizeFuelToken(raw: string) {
  if (raw.length > 64) return null;
  const compact = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  if (!/^BBV[A-F0-9]{16}$/.test(compact)) return null;
  return "BBV-" + compact.slice(3).match(/.{4}/g)!.join("-");
}
export async function findFuelToken(ctx: QueryCtx | MutationCtx, raw: string, user: Doc<"users">) {
  assertFuelTokenIssuer(user);
  const token = normalizeFuelToken(raw);
  if (!token) return null;
  const request = await ctx.db.query("website_fuel_requests").withIndex("by_token", q => q.eq("token", token)).unique();
  return request && canAccessBranch(user, request.branchId) ? request : null;
}
export async function ensureRequestToken(ctx: MutationCtx, request: Doc<"website_fuel_requests">) {
  if (request.token) return request.token;
  // The token is an opaque request reference, never a replacement for staff
  // authentication, branch authorization, customer verification or credit rules.
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`website-fuel:${request._id}:${attempt}`));
    const hex = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("").slice(0, 16).toUpperCase();
    const token = "BBV-" + hex.match(/.{4}/g)!.join("-");
    if (!await ctx.db.query("website_fuel_requests").withIndex("by_token", q => q.eq("token", token)).first()) {
      await ctx.db.patch("website_fuel_requests", request._id, { token });
      return token;
    }
  }
  throw new ConvexError("Could not allocate a fuel token. Refresh your account and try again.");
}
export async function checkTokenCustomer(ctx: QueryCtx | MutationCtx, request: Doc<"website_fuel_requests">) {
  const member = await ctx.db.get("website_members", request.memberId);
  const driver = await ctx.db.get("drivers", request.driverId);
  const branch = await ctx.db.get("branches", request.branchId);
  let phoneMatches = false;
  try { phoneMatches = !!driver && !!member && ghanaSmsPhone(driver.phone) === member.phone; } catch { /* invalid legacy phone fails closed */ }
  const eligible = member?.status === "verified" && member.driverId === request.driverId && member.branchId === request.branchId && driver?.isActive === true && driver.branchId === request.branchId && branch?.isActive === true && phoneMatches;
  return { member, driver, branch, eligible };
}
