import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, it, expect, vi } from "vitest";
import { BackupRestore } from "./BackupRestore";
const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), success: vi.fn(), error: vi.fn(), role: "owner" }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.query, mutation: mocks.mutation }), useQuery: () => ({ role: mocks.role }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
const backup = { manifest: { app: "bestbryt-fuel-credit", version: "2.0", records: 4, exportedAt: "2026-12-05T00:00:00Z" }, data: {} };
function select(content: unknown) {
  const file = new File([JSON.stringify(content)], "backup.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => JSON.stringify(content) });
  fireEvent.change(screen.getByLabelText("Choose fuel app backup"), { target: { files: [file] } });
}
beforeEach(() => { vi.clearAllMocks(); mocks.role = "owner"; });
it("reviews the chosen file before restoring, then downloads a recovery copy first", async () => {
  const events: string[] = [];
  mocks.query.mockImplementation(async () => { events.push("backup"); return backup; });
  mocks.mutation.mockImplementation(async () => { events.push("restore"); return { records: 4 }; });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:backup") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<BackupRestore />);
  expect(screen.getByRole("button", { name: "Restore Data" })).toBeEnabled();
  select(backup);
  await screen.findByRole("button", { name: "Confirm Restore" });
  expect(mocks.mutation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm Restore" }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Data restored successfully — 4 records."));
  expect(events).toEqual(["backup", "restore"]);
});
it("explains why legacy report-only files cannot restore balances", async () => {
  render(<BackupRestore />);
  select({ manifest: { version: "1.0" }, drivers: [] });
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("report summaries")));
  expect(mocks.mutation).not.toHaveBeenCalled();
});
it("disables restore for staff", () => {
  mocks.role = "staff";
  render(<BackupRestore />);
  expect(screen.getByRole("button", { name: "Restore Data" })).toBeDisabled();
});
it("shows the server's readable backup error", async () => {
  const { ConvexError } = await import("convex/values");
  mocks.query.mockRejectedValue(new ConvexError("Backup exceeds the supported size. Your data has not been changed."));
  render(<BackupRestore />);
  fireEvent.click(screen.getByRole("button", { name: /Full Backup/ }));
  await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("Backup exceeds the supported size. Your data has not been changed."));
});
it("accepts a backup above the old 700 KB file limit", async () => {
  render(<BackupRestore />);
  // Size limits must agree between download, file selection, and restore.
  select({ ...backup, data: { notes: "x".repeat(710000) } });
  expect(await screen.findByRole("button", { name: "Confirm Restore" })).toBeEnabled();
  expect(mocks.mutation).not.toHaveBeenCalled();
});
