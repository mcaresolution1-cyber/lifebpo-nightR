/** Background work the web app hands to the worker. The web app installs a BullMQ-backed queue at startup. */
export interface FileJobQueue {
  /** Scan the file (when scanning is on), read image dimensions and make a thumbnail. */
  processAttachment(attachmentId: string): Promise<void>;
}

const holder = globalThis as unknown as { __teamhubFileJobs?: FileJobQueue };

export function setFileJobQueue(queue: FileJobQueue | undefined) {
  holder.__teamhubFileJobs = queue;
}

export function fileJobQueue(): FileJobQueue | undefined {
  return holder.__teamhubFileJobs;
}

export const FILE_QUEUE = "files";

/** Virus scanning with ClamAV unless FILE_SCANNING=off. */
export function scanningEnabled() {
  return (process.env.FILE_SCANNING ?? "clamav") !== "off";
}

export function maxUploadBytes() {
  const mb = Number(process.env.MAX_UPLOAD_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 50) * 1024 * 1024;
}
