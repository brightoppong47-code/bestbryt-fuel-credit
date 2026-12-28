import { expect, it } from "vitest";
import { assignmentError, assignedBranchesFor } from "./teamAssignment";
const branches=[{_id:"north",isActive:true},{_id:"south",isActive:false}];
it("requires a loaded active branch for branch staff",()=>{
  expect(assignmentError("staff","north",[],undefined)).toMatch(/loading/);
  expect(assignmentError("staff","none",[],branches)).toMatch(/Choose an active/);
  expect(assignmentError("branch_secretary","south",[],branches)).toMatch(/inactive/);
  expect(assignmentError("staff","deleted",[],branches)).toMatch(/unavailable/);
  expect(assignmentError("branch_secretary","north",[],branches)).toBeNull();
});
it("requires a valid risk zone and enforces the supported branch count",()=>{
  expect(assignmentError("risk_manager","north",[],branches)).toMatch(/at least one/);
  expect(assignmentError("risk_manager","",["north","south"],branches)).toMatch(/inactive/);
  expect(assignmentError("risk_manager","",["north","north"],branches)).toBeNull();
  expect(assignmentError("risk_manager","",Array.from({length:51},(_,i)=>String(i)),branches)).toMatch(/at most 50/);
});
it("allows global roles without a single branch assignment",()=>{
  expect(assignmentError("owner","none",[],undefined)).toBeNull();
  expect(assignmentError("financial_officer","south",["south"],branches)).toBeNull();
});

it("ignores legacy zone fields for staff and respects an empty risk zone",()=>{
  expect(assignedBranchesFor({role:"staff",branchId:"north",branchIds:["south"]})).toEqual(["north"]);
  expect(assignedBranchesFor({role:"branch_secretary",branchIds:["south"]})).toEqual([]);
  expect(assignedBranchesFor({role:"risk_manager",branchId:"north",branchIds:[]})).toEqual([]);
  expect(assignedBranchesFor({role:"risk_manager",branchId:"north"})).toEqual(["north"]);
  expect(assignedBranchesFor({role:"risk_manager",branchIds:["south","south"]})).toEqual(["south"]);
  expect(assignedBranchesFor({role:"owner",branchId:"north"})).toEqual([]);
});
