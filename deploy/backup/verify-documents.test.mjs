import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { verifyDocuments } from './verify-documents.mjs';
test('restored document references detect missing, truncated and corrupted files', async () => {
  const root = await mkdtemp(join(tmpdir(),'trf-restore-'));
  try {
    await mkdir(join(root,'storage'));
    const bytes=Buffer.from('%PDF-test'),path='ticket.pdf';
    const doc={path,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
    const storage=join(root,'storage'); await writeFile(join(storage,path),bytes);
    assert.deepEqual(await verifyDocuments([doc],storage),{verified:1,legacyWithoutChecksum:0});
    assert.deepEqual(await verifyDocuments([{path,size:bytes.length}],storage),{verified:1,legacyWithoutChecksum:1});
    await assert.rejects(verifyDocuments([{...doc,path:'missing.pdf'}],storage),/ENOENT/);
    await writeFile(join(storage,path),'short'); await assert.rejects(verifyDocuments([doc],storage),/size mismatch/);
    await writeFile(join(storage,path),Buffer.alloc(bytes.length,65)); await assert.rejects(verifyDocuments([doc],storage),/checksum mismatch/);
    await writeFile(join(root,'outside.pdf'),bytes);
    await assert.rejects(verifyDocuments([{...doc,path:'../outside.pdf'}],storage),/outside storage/);
    await assert.rejects(verifyDocuments([{...doc,path:'..\\outside.pdf'}],storage),/Invalid document path/);
    await assert.rejects(verifyDocuments([{url:'legacy-url-only'}],storage),/Invalid document path/);
    assert.deepEqual(await verifyDocuments([],storage),{verified:0,legacyWithoutChecksum:0});
  } finally { await rm(root,{recursive:true,force:true}); }
});
