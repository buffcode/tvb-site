import { describe, expect, it } from 'vitest';
import { UPLOAD_ID, type UploadRecord, type UploadStore } from '../src/upload-store.ts';

/** What the upload page does once a file arrived: stores the bytes and sets `file` (and `preview`) on the record. */
export interface UploadStoreHarness {
  store: UploadStore;
  receive(id: string, file: string, bytes: Uint8Array, preview?: Uint8Array): Promise<void>;
  /** Overwrites fields of a stored record, as a tampered or broken record would look. */
  patch(id: string, fields: Partial<UploadRecord>): Promise<void>;
}

/** The behaviour every `UploadStore` must show; run it against each implementation. */
export function describeUploadStore(name: string, create: () => Promise<UploadStoreHarness>) {
  describe(`UploadStore ${name}`, () => {
    it('creates a record for the editor that expires in 30 minutes', async () => {
      const { store } = await create();
      const before = Date.now();
      const id = await store.create('erika@example.org');
      expect(id).toMatch(UPLOAD_ID);
      const record = (await store.record(id)) as UploadRecord;
      expect(record).toMatchObject({ id, editor: 'erika@example.org' });
      const expires = new Date(record.expiresAt).getTime();
      expect(expires).toBeGreaterThanOrEqual(before + 30 * 60_000);
      expect(expires).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    });

    it('gives each upload its own id', async () => {
      const { store } = await create();
      expect(await store.create('a@example.org')).not.toBe(await store.create('a@example.org'));
    });

    it('knows no record for an unknown or malformed id', async () => {
      const { store } = await create();
      expect(await store.record('a'.repeat(32))).toBeUndefined();
      expect(await store.record('../../etc/passwd')).toBeUndefined();
      expect(await store.bytes('../../etc/passwd', 'file')).toBeUndefined();
    });

    it('has no bytes before the upload arrived', async () => {
      const { store } = await create();
      const id = await store.create('erika@example.org');
      expect(await store.bytes(id, 'file')).toBeUndefined();
      expect(await store.bytes(id, 'preview')).toBeUndefined();
    });

    it('returns the file and the preview once they arrived', async () => {
      const { store, receive } = await create();
      const id = await store.create('erika@example.org');
      await receive(id, `${id}.webp`, new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]));
      expect((await store.record(id))?.file).toBe(`${id}.webp`);
      expect(await store.bytes(id, 'file')).toEqual(new Uint8Array([1, 2, 3]));
      expect(await store.bytes(id, 'preview')).toEqual(new Uint8Array([4, 5]));
    });

    it('has no preview for a file sent without one', async () => {
      const { store, receive } = await create();
      const id = await store.create('erika@example.org');
      await receive(id, `${id}.pdf`, new Uint8Array([9]));
      expect(await store.bytes(id, 'file')).toEqual(new Uint8Array([9]));
      expect(await store.bytes(id, 'preview')).toBeUndefined();
    });

    it('has no bytes for a record naming an invalid path', async () => {
      const { store, receive, patch } = await create();
      const id = await store.create('erika@example.org');
      await receive(id, '../x.png', new Uint8Array([1]), new Uint8Array([2]));
      expect(await store.bytes(id, 'file')).toBeUndefined();
      await patch(id, { preview: '../x.png' });
      expect(await store.bytes(id, 'preview')).toBeUndefined();
    });

    it('marks an upload as used', async () => {
      const { store, receive } = await create();
      const id = await store.create('erika@example.org');
      await receive(id, `${id}.png`, new Uint8Array([1]));
      await store.markUsed(id, 'media/foto.png');
      const record = await store.record(id);
      expect(record).toMatchObject({ usedAs: 'media/foto.png', file: `${id}.png` });
      expect(record?.usedAt).toEqual(expect.any(String));
    });

    it('ignores marking an unknown upload', async () => {
      const { store } = await create();
      await expect(store.markUsed('a'.repeat(32), 'media/x.png')).resolves.toBeUndefined();
    });
  });
}
