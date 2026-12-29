export const BACKUP_NAME_PREFIX = "kuroveil-cadangan-";

export function backupFileName(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${BACKUP_NAME_PREFIX}${year}${month}${day}.json`;
}
