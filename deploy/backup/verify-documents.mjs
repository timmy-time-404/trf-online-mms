import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Validate only files referenced by the restored database, including older metadata. */
export async function verifyDocuments(documents, root) {
  if (!Array.isArray(documents)) throw new Error('Invalid document manifest.');
  const base = await realpath(root);
  let legacy = 0;
  for (const doc of documents) {
    if (!doc || typeof doc.path !== 'string' || !doc.path || doc.path.includes('\\')) throw new Error('Invalid document path.');
    const path = await realpath(resolve(base, doc.path));
    if (!path.startsWith(base + sep)) throw new Error('Document outside storage root.');
    const bytes = await readFile(path);
    if (!Number.isSafeInteger(doc.size) || doc.size <= 0 || bytes.length !== doc.size) throw new Error(`Document size mismatch: ${doc.path}`);
    if (doc.sha256 !== undefined) {
      if (typeof doc.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(doc.sha256)
        || createHash('sha256').update(bytes).digest('hex') !== doc.sha256) throw new Error(`Document checksum mismatch: ${doc.path}`);
    } else legacy++;
  }
  return { verified:documents.length, legacyWithoutChecksum:legacy };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [manifest, root] = process.argv.slice(2);
  if (!manifest || !root) throw new Error('Usage: node verify-documents.mjs <manifest.json> <documents-directory>');
  console.log(JSON.stringify(await verifyDocuments(JSON.parse(await readFile(manifest,'utf8')),root)));
}
