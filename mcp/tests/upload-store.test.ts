import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalUploadStore } from '../src/local-uploads.ts';
import { describeUploadStore } from './upload-store-contract.ts';

describeUploadStore('LocalUploadStore', async () => {
  const pocDir = await mkdtemp(join(tmpdir(), 'tvb-uploads-'));
  const store = new LocalUploadStore(pocDir);
  return {
    store,
    // As the poc upload server does: `<id>.<ext>`, `<id>-preview.jpg`, then the record gets `file` and `preview`.
    async receive(id, file, bytes, preview) {
      const dir = join(pocDir, 'uploads');
      await writeFile(join(dir, file), bytes);
      if (preview) await writeFile(join(dir, `${id}-preview.jpg`), preview);
      const record = await store.record(id);
      await writeFile(
        join(dir, `${id}.json`),
        JSON.stringify({ ...record, file, ...(preview ? { preview: `${id}-preview.jpg` } : {}) }),
      );
    },
    async patch(id, fields) {
      const record = await store.record(id);
      await writeFile(
        join(pocDir, 'uploads', `${id}.json`),
        JSON.stringify({ ...record, ...fields }),
      );
    },
  };
});
