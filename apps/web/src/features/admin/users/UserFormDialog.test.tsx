// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {Employee,User} from '@/types';
import UserFormDialog from './UserFormDialog';

const api=vi.hoisted(()=>({create:vi.fn(),update:vi.fn(),request:vi.fn(),master:vi.fn(),close:vi.fn(),error:vi.fn()}));
vi.mock('@/store',()=>({useTRFStore:()=>({createUser:api.create,updateUser:api.update})}));
vi.mock('@/api/client',()=>({apiRequest:api.request}));
vi.mock('@/lib/employeeManagementApi',()=>({getEmployeeManagementMasterData:api.master}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:api.error}}));
const primary:User={id:'00000000-0000-4000-8000-000000000001',username:'example.employee',email:'employee@example.invalid',
 role:'EMPLOYEE',department:'HRMD',employeeId:'00000000-0000-4000-8000-000000000002',accountEmployeeId:'00000000-0000-4000-8000-000000000002',is_active:true};
const employee:Employee={id:primary.employeeId!,employeeCode:'8920001',employeeName:'Example Employee',employeeType:'EMPLOYEE',
 department:'HRMD',jobTitle:'Engineer',section:'Operations',email:primary.email,phone:'6281234567890',pointOfHire:'Manado'};
let container:HTMLDivElement,root:Root;
(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>{
 vi.clearAllMocks();api.request.mockResolvedValue([employee]);api.master.mockResolvedValue({masterData:{departments:['HRMD','Survey']}});
 api.create.mockResolvedValue(employee.employeeCode);api.update.mockResolvedValue(undefined);
 container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
async function render(user:User|null=primary){await act(async()=>root.render(<MemoryRouter><UserFormDialog open onOpenChange={api.close} user={user}/></MemoryRouter>));}
const input=(placeholder:string)=>document.querySelector(`input[placeholder="${placeholder}"]`) as HTMLInputElement;
async function fill(element:HTMLInputElement,value:string){await act(async()=>{
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}));
});}
async function role(value:string){const element=document.getElementById('user-role') as HTMLSelectElement;await act(async()=>{element.value=value;element.dispatchEvent(new Event('change',{bubbles:true}));});}
async function department(value:string){const element=document.getElementById('user-department') as HTMLSelectElement;await act(async()=>{element.value=value;element.dispatchEvent(new Event('change',{bubbles:true}));});}
async function submit(){await act(async()=>{document.querySelector('[role="dialog"] form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});}

it('allows editing all four account fields and saves an Employee account without changing its role',async()=>{
 await render();
 expect(input('john@example.com').disabled).toBe(false);expect((document.getElementById('user-role') as HTMLSelectElement).disabled).toBe(false);
 await fill(input('johndoe'),'updated.employee');await fill(input('john@example.com'),'updated@example.invalid');await department('Survey');await submit();
 expect(api.update).toHaveBeenCalledWith(primary.id,expect.objectContaining({username:'updated.employee',email:'updated@example.invalid',department:'Survey',role:'EMPLOYEE'}));
 expect(api.create).not.toHaveBeenCalled();expect(api.close).toHaveBeenCalledWith(false);
});

it('loads department choices from the employee master and rejects a missing HOD department',async()=>{
 await render({...primary,role:'HOD',department:undefined});
 const select=document.getElementById('user-department') as HTMLSelectElement;
 expect([...select.options].map(option=>option.value)).toContain('Survey');
 expect(api.master).toHaveBeenCalledTimes(1);
 await submit();
 expect(api.update).not.toHaveBeenCalled();
 expect(api.error).toHaveBeenCalledWith('Department wajib diisi untuk akun HOD atau ADMIN_DEPT.');
 await department('Survey');await submit();
 expect(api.update).toHaveBeenCalledWith(primary.id,expect.objectContaining({department:'Survey'}));
});

it('creates a new Admin Dept account with the exact department selected from master data',async()=>{
 await render(null);
 await fill(input('johndoe'),'new.admin');await fill(input('john@example.com'),'new@example.invalid');
 await role('ADMIN_DEPT');await department('Survey');
 const pic=document.getElementById('user-pic') as HTMLSelectElement;
 await act(async()=>{pic.value=employee.id;pic.dispatchEvent(new Event('change',{bubbles:true}));});
 await submit();
 expect(api.create).toHaveBeenCalledWith(expect.objectContaining({role:'ADMIN_DEPT',department:'Survey',account_employee_id:employee.id}));
});

it('preserves a legacy department outside the master until the user changes it',async()=>{
 await render({...primary,role:'HOD',department:'Legacy Dept'});
 const select=document.getElementById('user-department') as HTMLSelectElement;
 expect(select.value).toBe('Legacy Dept');
 expect(select.textContent).toContain('Legacy Dept');
 await submit();
 expect(api.update.mock.calls[0]![1].department).toBeUndefined();
});

it('creates a separate owned role account when a role is selected for an Employee',async()=>{
 await render();await role('HOD');
 expect(input('johndoe').value).toBe('example.employee.hod');
 expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Akun Employee');
 await submit();
 expect(api.create).toHaveBeenCalledWith(expect.objectContaining({username:'example.employee.hod',role:'HOD',account_employee_id:primary.employeeId}));
 expect(api.update).not.toHaveBeenCalled();expect(document.querySelector('[aria-label="Password sementara"]')).not.toBeNull();
 expect(api.close).not.toHaveBeenCalled();
});

it('restores the original suggested username when switching back to Employee and retains custom role usernames',async()=>{
 await render();await role('HOD');await role('EMPLOYEE');expect(input('johndoe').value).toBe(primary.username);
 await role('HR');await fill(input('johndoe'),'hr.custom');await role('PM');expect(input('johndoe').value).toBe('hr.custom');
});

it('keeps the form open and the Employee account untouched if creating the role account fails',async()=>{
 api.create.mockRejectedValue(new Error('Username sudah digunakan.'));
 await render();await role('HR');await submit();
 expect(api.error).toHaveBeenCalledWith('Username sudah digunakan.');expect(api.update).not.toHaveBeenCalled();expect(api.close).not.toHaveBeenCalled();
 expect(document.querySelector('[role="dialog"] form')).not.toBeNull();
});

it('edits email and role on an existing role account without creating another account',async()=>{
 const user:User={...primary,id:'00000000-0000-4000-8000-000000000003',username:'example.employee.hod',role:'HOD',employeeId:undefined};
 await render(user);expect(input('john@example.com').disabled).toBe(false);await fill(input('john@example.com'),'role@example.invalid');await role('GA');await submit();
 expect(api.update).toHaveBeenCalledWith(user.id,expect.objectContaining({email:'role@example.invalid',role:'GA'}));
 expect(api.update.mock.calls[0]![1]).not.toHaveProperty('account_employee_id');expect(api.create).not.toHaveBeenCalled();
});

it('does not replace an absent department or PIC when only an admin email is edited',async()=>{
 await render({...primary,role:'SUPER_ADMIN',department:undefined,accountEmployeeId:undefined,employeeId:undefined});
 await fill(input('john@example.com'),'admin@example.invalid');await submit();
 expect(api.update.mock.calls[0]![1].department).toBeUndefined();expect(api.update.mock.calls[0]![1]).not.toHaveProperty('account_employee_id');
});

it('does not create an unowned role if the Employee record is not linked',async()=>{
 await render({...primary,employeeId:undefined,accountEmployeeId:undefined});await role('HOD');await submit();
 expect(api.create).not.toHaveBeenCalled();expect(api.update).not.toHaveBeenCalled();
 expect(api.error).toHaveBeenCalledWith('Akun Employee belum terhubung ke data karyawan. Periksa data pada halaman Employees.');
});

it('distinguishes two PIC options with the same name by Employee ID',async()=>{
 const duplicate={...employee,id:'00000000-0000-4000-8000-000000000004',employeeCode:'8920002'};
 api.request.mockResolvedValue([employee,duplicate]);
 await render({...primary,role:'HOD'});
 const pic=document.getElementById('user-pic') as HTMLSelectElement;
 const labels=[...pic.options].map(option=>option.textContent ?? '');
 expect(labels).toEqual(expect.arrayContaining([expect.stringContaining('8920001'),expect.stringContaining('8920002')]));
 expect(labels.filter(label=>label.includes('Example Employee'))).toHaveLength(2);
});
