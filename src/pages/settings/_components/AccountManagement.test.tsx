import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getFunctionName } from "convex/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AccountManagement } from "./AccountManagement";

const mocks = vi.hoisted(() => ({ changeEmail: vi.fn().mockResolvedValue({ success: true }), reset: vi.fn(), status: vi.fn(), disabled: false, logs: [] as Array<{_id: string; performedBy: string; action: string; reason: string; createdAt: number}> }));
beforeEach(() => { vi.clearAllMocks(); mocks.disabled = false; mocks.logs = []; });
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => args === "skip" ? undefined : getFunctionName(ref) === "accountAdmin:listAccounts" ? [
    { _id: "owner", role: "owner", name: "Owner", accountDisabled: false },
    { _id: "staff", role: "staff", name: "Staff", email: "old@example.test", accountDisabled: mocks.disabled },
  ] : mocks.logs,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => getFunctionName(ref) === "staffCredentials:changeEmail" ? mocks.changeEmail : mocks.status,
  useAction: () => mocks.reset,
}));

it("requires email ownership confirmation and a reason before changing a staff login", async () => {
  render(<AccountManagement />);
  expect(screen.queryByText("Owner")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Correct email" }));
  const submit = screen.getByRole("button", { name: "Correct login email" });
  fireEvent.change(screen.getByLabelText("New email"), { target: { value: "new@example.test" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Correct typo" } });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(submit).toBeEnabled();
  fireEvent.click(submit);
  await waitFor(() => expect(mocks.changeEmail).toHaveBeenCalledWith({ userId: "staff", newEmail: "new@example.test", reason: "Correct typo", emailConfirmed: true }));
  expect(await screen.findByText(/Account updated/)).toBeInTheDocument();
});

it("suspends the selected staff account only after a reason is supplied", async () => {
  render(<AccountManagement />);
  fireEvent.click(screen.getByRole("button", { name: "Suspend" }));
  const submit = screen.getByRole("button", { name: "Suspend account" });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Staff left" } });
  fireEvent.click(submit);
  await waitFor(() => expect(mocks.status).toHaveBeenCalledWith({ userId: "staff", disabled: true, reason: "Staff left" }));
});

it("submits a password reset for the selected staff member", async () => {
  render(<AccountManagement />);
  fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: "Local-test-password-123!" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Account recovery" } });
  fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
  await waitFor(() => expect(mocks.reset).toHaveBeenCalledWith({ userId: "staff", newPassword: "Local-test-password-123!", reason: "Account recovery" }));
});

it("reactivates a suspended account with a reason", async () => {
  mocks.disabled = true;
  render(<AccountManagement />);
  fireEvent.click(screen.getByRole("button", { name: "Reactivate" }));
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Returned to work" } });
  fireEvent.click(screen.getByRole("button", { name: "Reactivate account" }));
  await waitFor(() => expect(mocks.status).toHaveBeenCalledWith({ userId: "staff", disabled: false, reason: "Returned to work" }));
});

it("shows account history and the administrator who performed the action", () => {
  mocks.logs = [{ _id: "log", performedBy: "owner", action: "account_disabled", reason: "Access review", createdAt: 1700000000000 }];
  render(<AccountManagement />);
  fireEvent.click(screen.getByRole("button", { name: "History" }));
  expect(screen.getByText("account disabled")).toBeInTheDocument();
  expect(screen.getByText("By Owner")).toBeInTheDocument();
  expect(screen.getByText("Access review")).toBeInTheDocument();
});

it("locks account fields and ignores repeated submissions while a reset is saving",async()=>{
  let finish: (()=>void) | undefined;
  mocks.reset.mockImplementationOnce(()=>new Promise<void>(resolve=>{finish=resolve;}));
  render(<AccountManagement/>);
  fireEvent.click(screen.getByRole("button",{name:"Reset password"}));
  fireEvent.change(screen.getByLabelText("New password"),{target:{value:"Training-example-123!"}});
  fireEvent.change(screen.getByLabelText("Reason"),{target:{value:"Account recovery"}});
  const form=screen.getByLabelText("Reason").closest("form")!;
  fireEvent.submit(form);
  expect(screen.getByLabelText("New password")).toBeDisabled();
  expect(screen.getByRole("button",{name:"Cancel"})).toBeDisabled();
  fireEvent.submit(form);
  expect(mocks.reset).toHaveBeenCalledTimes(1);
  finish?.();
  expect(await screen.findByText(/Account updated/)).toBeInTheDocument();
});
