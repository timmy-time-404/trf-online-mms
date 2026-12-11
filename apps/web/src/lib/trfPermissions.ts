import type { TRF, User } from '@/types';
type UserIdentity=Pick<User,'id'|'role'|'employeeId'>|null|undefined;
type TRFIdentity=Pick<TRF,'status'|'employeeId'|'createdByUserId'>;
export const isTRFOwner=(user:UserIdentity,trf:TRFIdentity)=>!!user?.employeeId && user.employeeId===trf.employeeId;
export const isCreatingDraftAdmin=(user:UserIdentity,trf:TRFIdentity)=>user?.role==='SUPER_ADMIN'
  && trf.status==='DRAFT' && !!trf.createdByUserId && trf.createdByUserId===user.id;
export const canEditTRF=(user:UserIdentity,trf:TRFIdentity)=>isCreatingDraftAdmin(user,trf)
  || (isTRFOwner(user,trf) && (trf.status==='DRAFT'||trf.status==='NEEDS_REVISION'));
export const canDeleteDraft=(user:UserIdentity,trf:TRFIdentity)=>trf.status==='DRAFT'
  && (isTRFOwner(user,trf)||isCreatingDraftAdmin(user,trf));
