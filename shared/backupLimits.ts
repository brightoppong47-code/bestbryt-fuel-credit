// Keep enough headroom for validating and replacing a snapshot atomically.
export const BACKUP_RECORD_LIMIT = 6000;
export const BACKUP_BYTE_LIMIT = 4 * 1024 * 1024;
// Older downloads were indented, so normalize whitespace before size checks.
export const BACKUP_FILE_BYTE_LIMIT = 16 * 1024 * 1024;
export const BACKUP_LIMIT_MESSAGE = "This backup exceeds 6,000 records or 4 MB. Your data has not been changed. Contact support for a full database backup.";
