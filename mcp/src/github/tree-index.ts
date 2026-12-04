import type { SourceEntry } from '@tvb/schema';

/** One path of a commit's tree; folders carry no id (nothing reads it), blobs their id and size. */
export interface IndexEntry {
  path: string;
  mode: string;
  type: string;
  sha?: string;
  size?: number;
}

/** The entries of one commit's tree by path, and the children of each folder in git's order. */
export interface TreeIndex {
  /** Id of the tree (not of the commit). */
  sha: string;
  entries: Map<string, IndexEntry>;
  children: Map<string, SourceEntry[]>;
}

/** A blob written by a commit: what `deriveIndex` needs to know about it. */
export interface WrittenBlob {
  path: string;
  mode: string;
  sha: string;
  size: number;
}

const folderOf = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
};

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

const kindOf = (entry: { mode: string; type: string }): SourceEntry['kind'] =>
  entry.mode === '120000' ? 'symlink' : entry.type === 'tree' ? 'directory' : 'file';

/** Git sorts a folder's entries by name, a subfolder as if its name ended in `/`. */
const gitKey = (entry: SourceEntry): string =>
  entry.kind === 'directory' ? `${entry.name}/` : entry.name;

const byGitOrder = (a: SourceEntry, b: SourceEntry): number => {
  const [x, y] = [gitKey(a), gitKey(b)];
  return x < y ? -1 : x > y ? 1 : 0;
};

function normalised(entry: IndexEntry): IndexEntry {
  if (entry.type === 'tree') return { path: entry.path, mode: entry.mode, type: entry.type };
  return {
    path: entry.path,
    mode: entry.mode,
    type: entry.type,
    ...(entry.sha === undefined ? {} : { sha: entry.sha }),
    ...(entry.size === undefined ? {} : { size: entry.size }),
  };
}

/** The index of a recursive tree listing (`GET /git/trees/<sha>?recursive=1`). */
export function indexTree(sha: string, tree: IndexEntry[]): TreeIndex {
  const entries = new Map<string, IndexEntry>();
  const children = new Map<string, SourceEntry[]>();
  for (const entry of tree) {
    entries.set(entry.path, normalised(entry));
    const folder = folderOf(entry.path);
    const list = children.get(folder) ?? [];
    list.push({ name: nameOf(entry.path), kind: kindOf(entry) });
    children.set(folder, list);
  }
  for (const list of children.values()) list.sort(byGitOrder);
  return { sha, entries, children };
}

/**
 * The index of the tree a commit made from `base`: `deletes` (files of `base`) removed, folders
 * left empty dropped, `writes` added with the folders above them. Equals `indexTree` of the new
 * tree as GitHub lists it, so a save needs no request to read its own result. Undefined when a
 * write puts a file where `base` has a folder or a folder where it has a file: how GitHub merges
 * that is not worth guessing, the caller reads the tree instead.
 */
export function deriveIndex(
  base: TreeIndex,
  sha: string,
  writes: WrittenBlob[],
  deletes: string[],
): TreeIndex | undefined {
  for (const write of writes) {
    if (base.entries.get(write.path)?.type === 'tree') return undefined;
    const segments = write.path.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      const above = base.entries.get(segments.slice(0, depth).join('/'));
      if (above !== undefined && above.type !== 'tree') return undefined;
    }
  }
  const entries = new Map(base.entries);
  const children = new Map([...base.children].map(([folder, list]) => [folder, [...list]]));

  const removeChild = (path: string): void => {
    const folder = folderOf(path);
    const list = (children.get(folder) ?? []).filter((child) => child.name !== nameOf(path));
    if (list.length > 0 || folder === '') {
      children.set(folder, list);
      return;
    }
    children.delete(folder);
    entries.delete(folder);
    removeChild(folder);
  };
  const setChild = (path: string, kind: SourceEntry['kind']): void => {
    const folder = folderOf(path);
    const list = (children.get(folder) ?? []).filter((child) => child.name !== nameOf(path));
    list.push({ name: nameOf(path), kind });
    list.sort(byGitOrder);
    children.set(folder, list);
  };

  for (const path of deletes) {
    if (entries.get(path)?.type !== 'blob') continue;
    entries.delete(path);
    removeChild(path);
  }
  for (const write of writes) {
    const segments = write.path.split('/');
    for (let depth = 1; depth < segments.length; depth += 1) {
      const folder = segments.slice(0, depth).join('/');
      if (entries.has(folder)) continue;
      entries.set(folder, { path: folder, mode: '040000', type: 'tree' });
      setChild(folder, 'directory');
    }
    const entry = {
      path: write.path,
      mode: write.mode,
      type: 'blob',
      sha: write.sha,
      size: write.size,
    };
    entries.set(write.path, entry);
    setChild(write.path, kindOf(entry));
  }
  if ((children.get('') ?? []).length === 0) children.delete('');
  return { sha, entries, children };
}

/** Git's id of a blob with `bytes`: SHA-1 of `blob <length>\0` and the bytes (WebCrypto). */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const data = new Uint8Array(header.length + bytes.length);
  data.set(header);
  data.set(bytes, header.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', data));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
