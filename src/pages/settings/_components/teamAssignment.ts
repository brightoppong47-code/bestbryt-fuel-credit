export type TeamRole = "owner" | "staff" | "branch_secretary" | "risk_manager" | "financial_officer";
type AssignmentBranch = { _id: string; isActive: boolean };

// Form validation only. Server authorization and assignment rules remain authoritative.
export function assignmentError(role: TeamRole, branchId: string, zone: readonly string[], branches?: readonly AssignmentBranch[]): string | null {
  if (role === "owner" || role === "financial_officer") return null;
  if (!branches) return "Wait for branches to finish loading.";
  const selected = role === "risk_manager" ? [...new Set(zone)] : branchId && branchId !== "none" ? [branchId] : [];
  if (!selected.length) return role === "risk_manager" ? "Select at least one active branch for the risk manager." : "Choose an active assigned branch.";
  if (selected.length > 50) return "Choose at most 50 branches.";
  if (selected.some(id => !branches.some(branch => branch._id === id && branch.isActive))) return "Remove inactive or unavailable branches and choose an active assignment.";
  return null;
}

type BranchAssignedUser = {role:TeamRole;branchId?:string;branchIds?:readonly string[]};
// Match the backend's assignedBranchIds semantics, including an explicitly empty risk zone.
export function assignedBranchesFor(user:BranchAssignedUser):string[] {
  if(user.role === "owner" || user.role === "financial_officer") return [];
  const ids = user.role === "risk_manager" && user.branchIds !== undefined
    ? user.branchIds
    : user.branchId ? [user.branchId] : [];
  return [...new Set(ids)];
}
