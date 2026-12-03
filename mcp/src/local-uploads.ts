import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UPLOAD_ID, type UploadRecord, type UploadStore } from './upload-store.ts';

const LIFETIME_MS = 30 * 60_000;
const UPLOAD_FILE = /^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/;

/** Uploads in `<pocDir>/uploads`: `<id>.json`, `<id>.<ext>` and `<id>-preview.jpg`, as the poc upload server writes them. */
export class LocalUploadStore implements UploadStore {
  private readonly dir: string;
  private readonly now: () => Date;

  constructor(pocDir: string, now: () => Date = () => new Date()) {
    this.dir = join(pocDir, 'uploads');
    this.now = now;
  }

  private recordPath(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  async create(editor: string): Promise<string> {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const record: UploadRecord = {
      id,
      editor,
      expiresAt: new Date(this.now().getTime() + LIFETIME_MS).toISOString(),
    };
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.recordPath(id), JSON.stringify(record, null, 2));
    return id;
  }

  async record(id: string): Promise<UploadRecord | undefined> {
    if (!UPLOAD_ID.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(this.recordPath(id), 'utf8')) as UploadRecord;
    } catch {
      return undefined;
    }
  }

  async bytes(id: string, which: 'file' | 'preview'): Promise<Uint8Array | undefined> {
    const record = await this.record(id);
    const name = which === 'file' ? record?.file : record?.preview;
    const valid = which === 'file' ? name && UPLOAD_FILE.test(name) : name === `${id}-preview.jpg`;
    if (!name || !valid) return undefined;
    try {
      return new Uint8Array(await readFile(join(this.dir, name)));
    } catch {
      return undefined;
    }
  }

  async markUsed(id: string, usedAs: string): Promise<void> {
    const record = await this.record(id);
    if (!record) return;
    await writeFile(
      this.recordPath(id),
      JSON.stringify({ ...record, usedAt: this.now().toISOString(), usedAs }, null, 2),
    );
  }
}
