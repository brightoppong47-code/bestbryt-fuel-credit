import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, it, expect, vi } from "vitest";
import { BackupRestore } from "./BackupRestore";
const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), deviceInfo: vi.fn(), deviceJson: vi.fn(), saveDevice: vi.fn(), role: "owner" }));
vi.mock("convex/react", () => ({ useConvex: () => ({ query: mocks.query, mutation: mocks.mutation }), useQuery: () => ({ _id: "test-owner", role: mocks.role }) }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error, info: mocks.info } }));
vi.mock("@/lib/deviceBackup", () => ({
  getDeviceBackupInfo: (...args: unknown[]) => mocks.deviceInfo(...args),
  getDeviceBackupJson: (...args: unknown[]) => mocks.deviceJson(...args),
  saveDeviceBackup: (...args: unknown[]) => mocks.saveDevice(...args),
}));
const backup = { manifest: { app: "bestbryt-fuel-credit", version: "2.0", records: 4, exportedAt: "2026-12-05T00:00:00Z" }, data: {} };
function select(content: unknown) {
  const file = new File([JSON.stringify(content)], "backup.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: async () => JSON.stringify(content) });
  fireEvent.change(screen.getByLabelText("Choose fuel app backup"), { target: { files: [file] } });
}
beforeEach(() => { vi.clearAllMocks(); mocks.role = "owner";
  mocks.deviceInfo.mockResolvedValue(undefined);
  mocks.deviceJson.mockResolvedValue(undefined);
  mocks.saveDevice.mockResolvedValue(undefined);
});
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

it("opens confirmation from a device backup after reload without choosing a file or auto-restoring", async () => {
  mocks.deviceInfo.mockResolvedValue({ name: "saved.json", date: backup.manifest.exportedAt, records: 4 });
  mocks.deviceJson.mockResolvedValue(JSON.stringify(backup));
  const first = render(<BackupRestore />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Restore Last Backup" })).toBeEnabled());
  first.unmount();
  render(<BackupRestore />);
  await waitFor(() => expect(screen.getByRole("button", { name: "Restore Last Backup" })).toBeEnabled());
  expect(mocks.mutation).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Restore Last Backup" }));
  expect(await screen.findByRole("button", { name: "Confirm Restore" })).toBeEnabled();
  expect(mocks.deviceJson).toHaveBeenCalledWith("test-owner");
  expect(mocks.mutation).not.toHaveBeenCalled();
});
it("commits the device copy before starting a full backup download", async () => {
  const events: string[] = [];
  mocks.query.mockResolvedValue(backup);
  mocks.saveDevice.mockImplementation(async () => { events.push("saved"); });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:backup") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { events.push("download"); });
  render(<BackupRestore />);
  fireEvent.click(screen.getByRole("button", { name: /Full Backup/ }));
  await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Backup complete — 4 records."));
  expect(events).toEqual(["saved", "download"]);
  expect(mocks.saveDevice).toHaveBeenCalledWith("test-owner", expect.objectContaining({ records: 4 }), JSON.stringify(backup));
});
it("still downloads when the phone cannot store the quick-restore copy", async () => {
  mocks.query.mockResolvedValue(backup);
  mocks.saveDevice.mockRejectedValue(new Error("Storage full"));
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:backup") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  const download = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  render(<BackupRestore />);
  fireEvent.click(screen.getByRole("button", { name: /Full Backup/ }));
  await waitFor(() => expect(mocks.info).toHaveBeenCalledWith(expect.stringContaining("Quick restore could not be saved")));
  expect(download).toHaveBeenCalledOnce();
  expect(mocks.mutation).not.toHaveBeenCalled();
});
