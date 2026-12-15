import { createTRFSchemaForDate, systemRecallEditSchemaForDate, trfPatchSchema, getNextStatus, missingApprover, businessDate,
  isHRLumpsumAmount, REVIEW_STATUSES, type TrfStatus, type WorkflowAction } from '@trf/shared';
import { HTTPException } from 'hono/http-exception';
import type postgres from 'postgres';
import { z } from 'zod';
import type { Actor } from '../../middleware/auth.ts';
import type { openDatabase } from '../../db/connection.ts';
import { assertStatus, canSeeTRF } from './policy.ts';
import * as repo from './repository.ts';
import * as workflow from './workflowRepository.ts';
import { assertVersion } from './concurrency.ts';

const lumpsumSchema = z.object({
  amount: z.number().refine(isHRLumpsumAmount, 'Nominal lumpsum tidak tersedia pada daftar resmi.'),
  note: z.string().default(''),
}).strict();
const remarksSchema = z.object({ remarks: z.string().default('') }).strict();
const approveSchema = remarksSchema.extend({ lumpsum: lumpsumSchema.optional() });
const verifySchema = remarksSchema.extend({ decision: z.enum(['YES', 'NO']) });
const reviseSchema = z.object({ remarks: z.string().refine((value) => value.trim().length > 0, 'Remarks wajib diisi untuk revisi.') }).strict();
const editSchema = z.object({ updates: trfPatchSchema, note: z.string().default(''), lumpsum: lumpsumSchema.optional() }).strict();
const processSchema = remarksSchema.extend({
  voucherDetails: z.object({ hotelVoucher: z.string().optional(), flightTicket: z.string().optional(),
    transportation: z.string().optional(), other: z.string().optional() }).strict().optional(),
  ga_documents: z.object({}).strict().optional(),
});
export type WorkflowKind = 'verify' | 'approve' | 'reject' | 'revise' | 'edit-approve' | 'process';
function parse<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (!result.success) throw new HTTPException(400, { message: result.error.issues[0]?.message ?? 'Data tidak valid.' });
  return result.data;
}
function nextStatus(current: string, actor: Actor, action: WorkflowAction) {
  try { return getNextStatus(current as TrfStatus, actor.role, action); }
  catch { throw new HTTPException(409, { message: 'Status TRF tidak mengizinkan tindakan ini.' }); }
}
export const createWorkflowService = (db: ReturnType<typeof openDatabase>) => ({
  queue: async (actor: Actor) => {
    if (actor.role==='SUPER_ADMIN') {
      const users = await workflow.activeApprovers(db);
      return (await repo.listRows(db,actor)).filter((row) => missingApprover(row.status,users,row.department,row.employee_id))
        .map((row) => ({...repo.trfDTO(row),blockedBy:missingApprover(row.status,users,row.department,row.employee_id)}));
    }
    const status = { ADMIN_DEPT: 'SUBMITTED', HOD: 'PENDING_APPROVAL', HR: 'HOD_APPROVED',
      PM: 'HR_APPROVED', GA: 'PM_APPROVED', SUPER_ADMIN: null, EMPLOYEE: null }[actor.role];
    if (!status) return [];
    return (await repo.listRows(db, actor, status)).map(repo.trfDTO);
  },
  act: async (actor: Actor, id: string, kind: WorkflowKind, body: unknown, expected: number) => db.begin(async (tx) => {
    const row = await repo.findRow(tx, id, true);
    if (!row) throw new HTTPException(404, { message: 'TRF tidak ditemukan.' });
    if (!canSeeTRF(actor, row)) throw new HTTPException(403, { message: 'Akses TRF ditolak.' });
    if (['verify', 'approve', 'edit-approve', 'process'].includes(kind)) {
      const [owner] = await tx`select coalesce(u.account_employee_id,u.employee_id,(select e.id from public.employees e where e.user_id=u.id)) as employee_id
        from public.users u where u.id=${actor.id}`;
      if (!owner?.employee_id) throw new HTTPException(403, { message: 'PIC akun role belum ditetapkan. Hubungi Super Admin untuk menghubungkan akun ke Employee pemiliknya.' });
      if (owner.employee_id === row.employee_id) throw new HTTPException(403, { message: 'Pengajuan pribadi harus diproses PIC lain yang berwenang. Akun role terpisah tetap milik orang yang sama.' });
    }
    assertVersion(row.version,expected);
    if ((kind === 'revise' || kind === 'reject') && await workflow.hasLinkedRecall(tx, id))
      throw new HTTPException(409, { message: 'TRF Early Recall dikelola melalui Early Recall. GA dapat mengedit atau memproses TRF; pembatalan recall dilakukan PM/SUPER_ADMIN.' });
    if (!REVIEW_STATUSES[actor.role].length) throw new HTTPException(403, { message: 'Peran tidak boleh menjalankan workflow.' });
    const now = new Date();
    const stamp = now.toISOString();
    const payload: Record<string, postgres.SerializableParameter> = { updated_at: now };
    let target = row.status;
    let remarks: string;
    let requiresDocument = false;
    let note: string;
    let action: WorkflowAction | undefined;
    let lumpsum: z.output<typeof lumpsumSchema> | undefined;
    const editedOnly = kind === 'edit-approve' && actor.role === 'GA';
    if (kind === 'verify') {
      assertStatus(row.status, ['SUBMITTED']);
      const input = parse(verifySchema, body);
      note = input.remarks;
      action = input.decision === 'YES' ? 'VERIFY' : 'REVISE';
      // NO sends the TRF back; its history remark becomes the employee's revision note.
      remarks = input.remarks || (input.decision === 'YES' ? `Verified by ${actor.role}` : 'Dikembalikan oleh Admin Dept untuk revisi');
      payload.admin_dept_verify = tx.json({ verified: input.decision === 'YES', verifiedAt: stamp,
        verifierId: actor.id, verifierName: actor.displayName, remarks: input.remarks });
    } else if (kind === 'edit-approve') {
      assertStatus(row.status, actor.role === 'HR' ? ['HOD_APPROVED'] : ['PM_APPROVED']);
      const input = parse(editSchema, body);
      note = input.note;
      if (input.updates.employeeId && input.updates.employeeId !== row.employee_id)
        throw new HTTPException(403, { message: 'Pemilik TRF tidak boleh diubah.' });
      const current = repo.trfDTO(row);
      const linkedRecallEdit = row.travel_purpose === 'EARLY_RECALL' && actor.role === 'GA'
        && await workflow.hasLinkedRecall(tx, id);
      const originalStart = current.purposeEntries[0]?.startDate ?? current.startDate;
      const editedStart = input.updates.purposeEntries?.[0]?.startDate
        ?? (current.purposeEntries.length ? originalStart : input.updates.startDate ?? originalStart);
      // D8 measures an unchanged trip against its original submission, not the review day.
      const submissionDate = editedStart === originalStart
        ? row.urgency_reference_date ? businessDate(new Date(row.urgency_reference_date))
          : row.submitted_at ? businessDate(new Date(row.submitted_at)) : undefined : undefined;
      const changed = parse((linkedRecallEdit ? systemRecallEditSchemaForDate : createTRFSchemaForDate)(submissionDate), { employeeId: row.employee_id,
        travelPurpose: current.travelPurpose, startDate: current.startDate, endDate: current.endDate,
        purposeRemarks: current.purposeRemarks, purposeEntries: current.purposeEntries.length ? current.purposeEntries : undefined,
        accommodation: current.accommodation, accommodations: current.accommodations,
        travelArrangements: current.travelArrangements, lateSubmissionReason: current.lateSubmissionReason, ...input.updates });
      if (linkedRecallEdit && (changed.travelPurpose !== 'EARLY_RECALL' || changed.purposeEntries?.length !== 1
        || changed.purposeEntries[0]?.travelPurpose !== 'EARLY_RECALL'))
        throw new HTTPException(400, { message: 'Tujuan Early Recall pada TRF tertaut tidak boleh diubah.' });
      Object.assign(payload, repo.fields(tx, changed));
      if (editedStart !== originalStart) payload.urgency_reference_date = businessDate(now);
      lumpsum = input.lumpsum;
      if (editedOnly && lumpsum) throw new HTTPException(400, { message: 'Lumpsum hanya dapat diisi HR.' });
      remarks = input.note.trim() || (editedOnly
        ? `Detail TRF diedit oleh GA (${actor.displayName}), menunggu proses dokumen.`
        : 'TRF diedit dan disetujui otomatis oleh HR');
      if (!editedOnly) action = 'APPROVE';
    } else if (kind === 'process') {
      const input = parse(processSchema, body);
      note = input.remarks;
      action = 'APPROVE';
      remarks = input.remarks || 'TRF Processed by GA';
      payload.ga_process = tx.json({ processed: true, processedAt: stamp, processorId: actor.id,
        processorName: actor.displayName, voucherDetails: input.voucherDetails ?? {}, remarksToEmployee: input.remarks });
      requiresDocument = true;
    } else {
      const input = kind === 'approve' ? parse(approveSchema, body)
        : parse(reviseSchema, body);
      note = input.remarks;
      action = kind === 'approve' ? 'APPROVE' : kind === 'reject' ? 'REJECT' : 'REVISE';
      remarks = input.remarks || `${action} by ${actor.role}`;
      if (kind === 'approve') lumpsum = parse(approveSchema, body).lumpsum;
    }
    if (action) {
      target = nextStatus(row.status, actor, action);
      // D4: checked after role/status so an illegal action still reports 403/409.
      if (requiresDocument && !Object.values((row.ga_documents ?? {}) as Record<string, unknown>)
        .some((doc) => typeof doc === 'object' && doc !== null && 'path' in doc))
        throw new HTTPException(400, { message: 'Upload minimal 1 dokumen (voucher/tiket) sebelum memproses TRF ini.' });
      // D2: no stage is skipped, regardless of active approver availability.
      if (action === 'APPROVE' && kind !== 'process') {
        const approval = { status: 'APPROVED', actionAt: stamp, actionById: actor.id,
          actionByName: actor.displayName, remarks: note };
        if (actor.role === 'HOD' || actor.role === 'HR')
          payload.parallel_approval = tx.json({ ...(row.parallel_approval ?? {}), [actor.role.toLowerCase()]: approval });
        if (actor.role === 'PM') payload.pm_approval = tx.json({ approved: true, approvedAt: stamp,
          approverId: actor.id, approverName: actor.displayName, remarks: approval.remarks });
        if (actor.role === 'HR') {
          if (!lumpsum) throw new HTTPException(400, { message: 'Pilih nominal lumpsum sebelum melakukan approval.' });
          Object.assign(payload, { lumpsum_amount: lumpsum.amount, lumpsum_currency: 'IDR',
            lumpsum_note: lumpsum.note.trim(), lumpsum_input_by: actor.id, lumpsum_input_at: now });
        } else if (lumpsum) throw new HTTPException(400, { message: 'Lumpsum hanya dapat diisi HR.' });
      }
    }
    payload.status = target;
    if (!await workflow.saveWorkflow(tx, row, payload)) throw new HTTPException(409, { message: 'TRF berubah selama penyimpanan.' });
    await repo.writeHistory(tx, actor, id, row.status, target, remarks);
    await workflow.enqueueNotification(tx, row, actor, target, remarks, editedOnly);
    if (kind === 'edit-approve') await workflow.notifyOwner(tx, row, actor, note);
    if (kind === 'reject') await workflow.notifyOwner(tx,row,actor,note,`TRF ${row.trf_number} ditolak`);
    // #14: in-app notifications for the next stage and for the owner when they have to act or can travel.
    if (target !== row.status) await workflow.notifyNextApprovers(tx, row, actor, target);
    if (target === 'NEEDS_REVISION')
      await workflow.notifyOwner(tx, row, actor, note.trim() || 'Silakan perbaiki TRF lalu kirim ulang.', `TRF ${row.trf_number} perlu direvisi`);
    if (target === 'GA_PROCESSED')
      await workflow.notifyOwner(tx, row, actor, note.trim() || 'Tiket/voucher dapat diunduh di halaman detail TRF.',
        `Tiket/voucher TRF ${row.trf_number} sudah siap`);
    return repo.trfDTO((await repo.findRow(tx, id))!);
  }),
});
