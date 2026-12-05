import { getDeviceBackupInfo, getDeviceBackupJson, saveDeviceBackup, type DeviceBackupInfo } from "@/lib/deviceBackup";
import { ConvexError } from "convex/values";
import { BACKUP_BYTE_LIMIT, BACKUP_FILE_BYTE_LIMIT, BACKUP_LIMIT_MESSAGE } from "../../../../shared/backupLimits";
import { useEffect, useRef, useState } from "react";
import { useConvex, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api.js";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Download, Upload, AlertTriangle, Loader2, Database } from "lucide-react";
import { toast } from "sonner";
import Papa from "papaparse";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog.tsx";

function backupError(err: unknown, fallback: string) {
  if (err instanceof ConvexError && typeof err.data === "string") return err.data;
  if (err instanceof Error && !err.message.includes("Server Error")) return err.message;
  return fallback;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([(typeof data === "string" ? data : JSON.stringify(data))], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function downloadCsv(rows: Record<string, string>[], filename: string) {
  const csv = Papa.unparse(rows, { quotes: true, header: true });
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Backup & Restore Card ────────────────────────────────────────────────────

export function BackupRestore() {
  const convex = useConvex();
  const [loading, setLoading] = useState<string | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [selected, setSelected] = useState<{ json: string; name: string; records: number; date: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const currentUser = useQuery(api.users.getCurrentUserData);
  const isOwner = currentUser?.role === "owner";
  const ownerId = isOwner ? currentUser?._id : undefined;
  const [deviceBackup, setDeviceBackup] = useState<DeviceBackupInfo | null>(null);
  useEffect(() => {
    let active = true;
    setDeviceBackup(null);
    if (ownerId) void getDeviceBackupInfo(ownerId).then(info => {
      if (active) setDeviceBackup(info ?? null);
    }).catch(() => { /* File-based backup stays available if device storage is disabled. */ });
    return () => { active = false; };
  }, [ownerId]);

  const restoreDeviceBackup = async () => {
    if (!ownerId || !deviceBackup || loading) return;
    setLoading("reading");
    try {
      const json = await getDeviceBackupJson(ownerId);
      if (!json) throw new Error("The saved backup is no longer on this device. Download a new Full Backup first.");
      const backup = JSON.parse(json);
      if (backup?.manifest?.app !== "bestbryt-fuel-credit" || backup.manifest.version !== "2.0") throw new Error("The saved backup is invalid. Download a new Full Backup.");
      setSelected({ json, name: deviceBackup.name, records: backup.manifest.records, date: backup.manifest.exportedAt });
      setRestoreOpen(true);
    } catch (err) {
      toast.error(backupError(err, "Cannot open the saved backup. Download a new Full Backup first."));
    } finally { setLoading(null); }
  };

  const chooseBackup = async (file?: File) => {
    if (!file) return;
    setLoading("reading");
    try {
      if (file.size > BACKUP_FILE_BYTE_LIMIT) throw new Error(BACKUP_LIMIT_MESSAGE);
      const backup = JSON.parse(await file.text());
      const json = JSON.stringify(backup);
      if (new TextEncoder().encode(json).length > BACKUP_BYTE_LIMIT) throw new Error(BACKUP_LIMIT_MESSAGE);
      if (backup?.manifest?.app !== "bestbryt-fuel-credit" || backup.manifest.version !== "2.0" || !backup.data) {
        throw new Error("Choose a Full Backup made with the updated fuel app. Older backups contain report summaries and cannot safely restore balances.");
      }
      setSelected({ json, name: file.name, records: backup.manifest.records, date: backup.manifest.exportedAt });
      setRestoreOpen(true);
    } catch (err) {
      toast.error(backupError(err, "Cannot read this backup file. Choose a valid fuel app JSON backup."));
    } finally {
      setLoading(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const handleRestore = async () => {
    if (!selected || loading) return;
    setLoading("restore");
    try {
      // Keep a fresh recovery copy before sending any changes to the server.
      const recovery = await convex.query(api.backups.download, {});
      downloadJson(recovery, `BBV-Before-Restore-${Date.now()}.json`);
      const result = await convex.mutation(api.backups.restore, { backupJson: selected.json });
      toast.success(`Data restored successfully — ${result.records} records.`);
      setRestoreOpen(false);
      setSelected(null);
    } catch (err) {
      toast.error(backupError(err, "Restore failed. Your data has not been changed. Refresh the app and try again."));
    } finally {
      setLoading(null);
    }
  };

  const today = new Date().toISOString().slice(0, 10);

  // ── Full JSON backup ────────────────────────────────────────────────────────

  const handleFullBackup = async () => {
    setLoading("full");
    try {
      const backup = await convex.query(api.backups.download, {});
      const name = `BBV-Backup-${today}.json`;
      const json = JSON.stringify(backup);
      let saved = false;
      if (ownerId) {
        try {
          const info = { name, date: backup.manifest.exportedAt, records: backup.manifest.records };
          // Finish saving before Android opens its download notification.
          await saveDeviceBackup(ownerId, info, json);
          setDeviceBackup(info);
          saved = true;
        } catch { /* Keep the download available when browser storage is full/disabled. */ }
      }
      downloadJson(json, name);
      toast.success(`Backup complete — ${backup.manifest.records} records.`);
      if (!saved) toast.info("Download complete. Quick restore could not be saved on this device; keep the downloaded file.");
    } catch (err) {
      toast.error(backupError(err, "Backup could not complete. Refresh the app and try again. If it continues, contact admin."));
    } finally {
      setLoading(null);
    }
  };

  // ── CSV Export (all data) ───────────────────────────────────────────────────

  const handleCsvBackup = async () => {
    setLoading("csv");
    try {
      const [transactions, drivers, payments] = await Promise.all([
        convex.query(api.exports.getAllTransactionsForExport, {}),
        convex.query(api.exports.getAllDriversForExport, {}),
        convex.query(api.exports.getAllPaymentsForExport, {}),
      ]);

      downloadCsv(drivers as Record<string, string>[], `BBV-Drivers-${today}.csv`);
      await new Promise((r) => setTimeout(r, 300));
      downloadCsv(transactions as Record<string, string>[], `BBV-Transactions-${today}.csv`);
      await new Promise((r) => setTimeout(r, 300));
      downloadCsv(payments as Record<string, string>[], `BBV-Payments-${today}.csv`);

      toast.success("3 CSV files downloaded — Drivers, Transactions, and Payments.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "CSV export failed.");
    } finally {
      setLoading(null);
    }
  };

  return (
    <>
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="w-4 h-4 text-primary" />
            Backup &amp; Restore
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Download your business records as a JSON backup and restore them here when needed.
            CSV files open cleanly in Excel and Google Sheets.
          </p>

          {/* Download options */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              onClick={handleFullBackup}
              disabled={loading !== null || !isOwner}
              className="flex items-center gap-3 rounded-xl border p-3.5 text-left hover:bg-muted/50 transition-colors disabled:opacity-50"
            >
              <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                {loading === "full"
                  ? <Loader2 className="w-4 h-4 text-primary animate-spin" />
                  : <Download className="w-4 h-4 text-primary" />}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">Full Backup (JSON)</p>
                <p className="text-xs text-muted-foreground">Business records and settings</p>
              </div>
            </button>

            <button
              onClick={handleCsvBackup}
              disabled={loading !== null}
              className="flex items-center gap-3 rounded-xl border p-3.5 text-left hover:bg-muted/50 transition-colors disabled:opacity-50"
            >
              <div className="w-9 h-9 rounded-lg bg-green-100 dark:bg-green-950/40 flex items-center justify-center shrink-0">
                {loading === "csv"
                  ? <Loader2 className="w-4 h-4 text-green-600 animate-spin" />
                  : <Download className="w-4 h-4 text-green-600 dark:text-green-400" />}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold">Export CSV Files</p>
                <p className="text-xs text-muted-foreground">3 files — Drivers, Transactions, Payments</p>
              </div>
            </button>
          </div>

          <div className="rounded-xl border p-3.5 space-y-2">
            <p className="text-sm font-semibold">Quick restore on this device</p>
            <p className="text-xs text-muted-foreground">Avoid the phone's file chooser. Download a Full Backup first, then restore its saved copy here.</p>
            {deviceBackup && <p className="text-xs text-muted-foreground">{deviceBackup.records} records · {new Date(deviceBackup.date).toLocaleString()}</p>}
            <Button className="w-full" variant="secondary" disabled={!ownerId || !deviceBackup || loading !== null} onClick={restoreDeviceBackup}>Restore Last Backup</Button>
          </div>
          <input ref={fileInput} type="file" accept=".json,application/json" className="hidden" aria-label="Choose fuel app backup" onChange={e => void chooseBackup(e.target.files?.[0])} />
          <Button className="w-full" disabled={!isOwner || loading !== null} onClick={() => fileInput.current?.click()}>
            {loading === "restore" || loading === "reading" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
            {loading === "restore" ? "Restoring data…" : "Restore Data"}
          </Button>
          <p className="text-xs text-muted-foreground">Admin only. Choose your fuel app JSON backup, review it, then confirm. Login accounts and connection secrets are kept. Images require the original stored files. In-app restore supports up to 6,000 records and 4 MB.</p>
        </CardContent>
      </Card>

      <Dialog open={restoreOpen} onOpenChange={open => { if (loading !== "restore") setRestoreOpen(open); }}>
        <DialogContent onInteractOutside={e => { if (loading === "restore") e.preventDefault(); }} onEscapeKeyDown={e => { if (loading === "restore") e.preventDefault(); }}>
          <DialogHeader><DialogTitle>Restore Data</DialogTitle></DialogHeader>
          <div className="space-y-3 text-sm">
            <p className="break-all font-medium">{selected?.name}</p>
            <p>{selected?.records} records · Backup date: {selected?.date ? new Date(selected.date).toLocaleString() : ""}</p>
            <p className="flex gap-2"><AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />This replaces current business records with the selected backup. Changes made after that backup will be removed.</p>
            <p className="text-muted-foreground">A copy of your current data will download first. Keep this page open until the restore finishes.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={loading === "restore"} onClick={() => setRestoreOpen(false)}>Cancel</Button>
            <Button disabled={loading !== null} onClick={handleRestore}>{loading === "restore" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}{loading === "restore" ? "Restoring…" : "Confirm Restore"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
