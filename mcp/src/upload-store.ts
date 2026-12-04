export const UPLOAD_ID = /^[0-9a-f]{32}$/;
/** The name of an uploaded file, `<id>.<ext>`; the group is the extension. */
export const UPLOAD_FILE = /^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/;

/**
 * An upload: `file` and `preview` (`<id>-preview.jpg`, a small JPEG of a photo, sent in the same request)
 * are set by the upload page, `usedAt` and `usedAs` (the media file it became) by the save tools.
 */
export interface UploadRecord {
  id: string;
  editor: string;
  expiresAt: string;
  file?: string;
  preview?: string;
  usedAt?: string;
  usedAs?: string;
}

/** Where uploads live: a directory in Node, a bucket in a Worker. */
export interface UploadStore {
  /** New record for `editor`, valid for 30 minutes; returns its id (32 hex chars). */
  create(editor: string): Promise<string>;
  record(id: string): Promise<UploadRecord | undefined>;
  /** Bytes of the uploaded file or its preview; undefined when absent. */
  bytes(id: string, which: 'file' | 'preview'): Promise<Uint8Array | undefined>;
  markUsed(id: string, usedAs: string): Promise<void>;
}
