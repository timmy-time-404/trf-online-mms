// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAuthStore, useTRFStore } from '@/store';
import type { EmployeeManagementRecord } from '@/lib/employeeManagementApi';
import EmployeeManagementPage from './EmployeeManagementPage';

const api=vi.hoisted(()=>({master:vi.fn(),list:vi.fn(),update:vi.fn(),error:vi.fn()}));
vi.mock('@/lib/employeeManagementApi',async importOriginal=>({
  ...await importOriginal<typeof import('@/lib/employeeManagementApi')>(),
  getEmployeeManagementMasterData:api.master,listEmployeeManagementRecords:api.list,updateEmployeeManagement:api.update,
}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:api.error}}));

const imported:EmployeeManagementRecord={employee_id:'00000000-0000-4000-8000-000000000001',employee_code:'8920001',employee_name:'Imported Employee',
  employee_type:'EMPLOYEE',email:'imported@example.invalid',phone:'6281234567890',department:'HRMD',section:'Operations',job_title:'Engineer',
  join_date:'2026-01-01',birth_date:null,point_of_hire:'Manado',employee_is_active:true,user_is_active:true,
  user_id:'00000000-0000-4000-8000-000000000002',username:'imported.employee',must_change_password:true,
  roster_code:'8:2',roster_effective_from:'2026-01-01',site_location_id:null,planned_site_in:null,site_cycle_id:null,
  user_role:'EMPLOYEE',roster_assignment_id:'assignment-1',roster_pattern_id:'roster-1',roster_name:'8:2',
  site_days:56,leave_days:14,roster_effective_to:null,cycle_number:null,cycle_status:null,site_name:null,
  planned_site_out:null,planned_leave_start:null,planned_leave_end:null,actual_site_in:null,actual_site_out:null,
  actual_leave_start:null,actual_leave_end:null,schedule_editable:true,role_accounts:[]};
const listOf=(items:EmployeeManagementRecord[],total=items.length)=>({items,total,returned:items.length,summary:{total:1605,active:1604,planned:3}});
let container:HTMLDivElement,root:Root;
(globalThis as typeof globalThis & {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
beforeEach(()=>{
  vi.clearAllMocks();
  api.master.mockResolvedValue({masterData:{departments:['HRMD'],employee_types:['EMPLOYEE','VISITOR'],
    rosters:[{id:'roster-1',code:'8:2',site_days:56,leave_days:14}],sites:[]}});
  api.list.mockResolvedValue(listOf([imported]));api.update.mockResolvedValue({success:true});
  useTRFStore.setState({fetchEmployees:vi.fn().mockResolvedValue(undefined)});
  container=document.createElement('div');document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();});
async function edit(role:'HR'|'SUPER_ADMIN'){
  useAuthStore.setState({currentUser:{id:'actor',username:'operator',email:'operator@example.invalid',role,department:'HRMD'}});
  await act(async()=>root.render(<EmployeeManagementPage/>));
  const button=[...container.querySelectorAll('button')].find(button=>button.textContent?.trim()==='Edit');
  expect(button).toBeDefined();await act(async()=>button!.click());
}
async function submit(){
  const form=document.querySelector('[role="dialog"] form')!;
  await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
}

it.each(['HR','SUPER_ADMIN'] as const)('%s saves an imported profile without a SITE or invented D1',async role=>{
  await edit(role);
  const toggle=document.querySelector('[role="dialog"] input[type="checkbox"]') as HTMLInputElement;
  expect(toggle.checked).toBe(false);
  const d1=document.getElementById('employee-d1') as HTMLInputElement;
  expect(d1.value).toBe('');
  expect(d1.closest('fieldset')?.disabled).toBe(true);
  const title=document.getElementById('employee-job-title') as HTMLInputElement;
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(title,'Updated engineer');
    title.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await submit();
  expect(api.update).toHaveBeenCalledOnce();
  const sent=api.update.mock.calls[0]![0];
  expect(sent).toMatchObject({employeeId:imported.employee_id,jobTitle:'Updated engineer'});
  for(const key of ['rosterCode','siteLocationId','plannedD1'])expect(sent).not.toHaveProperty(key);
  expect(api.error).not.toHaveBeenCalled();
});

it('requires complete planning information only after the user chooses to edit the schedule',async()=>{
  await edit('HR');
  const toggle=document.querySelector('[role="dialog"] input[type="checkbox"]') as HTMLInputElement;
  await act(async()=>toggle.click());
  expect((document.getElementById('employee-d1')!.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false);
  await submit();
  expect(api.update).not.toHaveBeenCalled();expect(api.error).toHaveBeenCalledWith('Site wajib dipilih.');
});

it('sends an explicit null when an existing birth date is cleared',async()=>{
  api.list.mockResolvedValue(listOf([{...imported,birth_date:'1995-08-17'}]));
  await edit('HR');
  const input=document.getElementById('employee-birth-date') as HTMLInputElement;
  expect(input.value).toBe('1995-08-17');
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await submit();
  expect(api.update).toHaveBeenCalledOnce();
  expect(api.update.mock.calls[0]![0]).toHaveProperty('birthDate',null);
});

const button=(label:string)=>[...container.querySelectorAll('button')].find(item=>item.textContent?.trim()===label) as HTMLButtonElement;
const showPage=async()=>{
  useAuthStore.setState({currentUser:{id:'actor',username:'operator',email:'operator@example.invalid',role:'HR',department:'HRMD'}});
  await act(async()=>root.render(<EmployeeManagementPage/>));
};
const type=async(input:HTMLInputElement,value:string)=>act(async()=>{
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
});

it('shows directory totals from the server and pages through every employee',async()=>{
  api.list.mockResolvedValue(listOf([imported],1605));
  await showPage();
  expect(container.textContent).toContain('1.605');expect(container.textContent).toContain('1.604');
  expect(api.list).toHaveBeenLastCalledWith({search:'',includeInactive:true,limit:50,offset:0});
  expect(container.textContent).toContain('Halaman 1 dari 33');
  expect(button('Sebelumnya').disabled).toBe(true);
  await act(async()=>button('Berikutnya').click());
  expect(api.list).toHaveBeenLastCalledWith({search:'',includeInactive:true,limit:50,offset:50});
  expect(container.textContent).toContain('Halaman 2 dari 33');
});

it('searches on the server from the first page after typing stops',async()=>{
  vi.useFakeTimers();
  try {
    api.list.mockResolvedValue(listOf([imported],1605));
    await showPage();
    await act(async()=>button('Berikutnya').click());
    const calls=api.list.mock.calls.length;
    const input=container.querySelector('input[placeholder^="Cari Employee"]') as HTMLInputElement;
    await type(input,'wid');await type(input,'widodo');
    expect(api.list).toHaveBeenCalledTimes(calls);
    await act(async()=>{await vi.advanceTimersByTimeAsync(400);});
    expect(api.list).toHaveBeenCalledTimes(calls+1);
    expect(api.list).toHaveBeenLastCalledWith({search:'widodo',includeInactive:true,limit:50,offset:0});
    expect(document.contains(input)).toBe(true);
  } finally { vi.useRealTimers(); }
});

it('ignores a slow answer that arrives after a newer one',async()=>{
  const pending:((value:unknown)=>void)[]=[];
  api.list.mockImplementation(()=>new Promise(resolve=>pending.push(resolve)));
  await showPage();
  const inactive=container.querySelector('input[type="checkbox"]') as HTMLInputElement;
  await act(async()=>inactive.click());
  await act(async()=>pending[1]!(listOf([{...imported,employee_name:'Newest Result'}])));
  await act(async()=>pending[0]!(listOf([{...imported,employee_name:'Stale Result'}])));
  expect(container.textContent).toContain('Newest Result');expect(container.textContent).not.toContain('Stale Result');
});

it('returns to the last page when the current page no longer exists',async()=>{
  api.list.mockResolvedValueOnce(listOf([imported],51)).mockResolvedValueOnce(listOf([],50)).mockResolvedValue(listOf([imported],50));
  await showPage();
  await act(async()=>button('Berikutnya').click());
  expect(api.list).toHaveBeenLastCalledWith({search:'',includeInactive:true,limit:50,offset:0});
  expect(container.textContent).toContain('Imported Employee');
});
