import {expect,test} from '@playwright/test';
import {inDays,loginAs} from './helpers';

for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
 test(`Edit User saves account fields and creates a separate owned role at ${viewport.width}px`,async({browser})=>{
  const page=await loginAs(browser,'superadmin');await page.setViewportSize(viewport);
  const headers={Origin:new URL(page.url()).origin};const suffix=`${Date.now()}_${viewport.width}`;
  const siteResponse=await page.request.post('/api/locations',{headers,data:{name:`User edit site ${suffix}`,code:`USER_EDIT_${suffix}`}});
  expect(siteResponse.status()).toBe(201);const site=await siteResponse.json();
  const createResponse=await page.request.post('/api/employee-management',{headers,data:{action:'create',operationKey:crypto.randomUUID(),
   employeeCode:`8${Date.now().toString().slice(-6)}`,employeeName:`User Edit Fixture ${suffix}`,employeeType:'EMPLOYEE',
   email:`original.${suffix}@example.invalid`,phone:'081234567890',department:'HRMD',section:'Operations',jobTitle:'Browser fixture',
   joinDate:inDays(-30),pointOfHire:'Manado',rosterCode:'8:2',siteLocationId:site.id,plannedD1:inDays(30)}});
  expect(createResponse.status()).toBe(200);const created=await createResponse.json();
  const employeeId=created.result.employee.id,primaryId=created.result.user.id;
  try{
   const readUsers=async()=>(await page.request.get('/api/users')).json();
   const readProfile=async()=>(await (await page.request.get('/api/employees')).json()).find((item:{id:string})=>item.id===employeeId);
   const profileBefore=await readProfile();const countBefore=(await readUsers()).length;
   await page.goto('/admin/users');
   const row=(username:string)=>page.getByRole('row').filter({has:page.getByRole('cell',{name:username,exact:true})});
   await row(created.credentials.username).getByRole('button',{name:'Edit',exact:true}).click();
   const edit=page.getByRole('dialog',{name:'Edit User',exact:true});
   for(const label of ['Username','Email','Role','Department'])await expect(edit.getByLabel(label,{exact:true})).toBeEnabled();
   const username=`edited.fixture.${suffix}`,email=`edited.${suffix}@example.invalid`;
   await edit.getByLabel('Username',{exact:true}).fill(username);await edit.getByLabel('Email',{exact:true}).fill(email);
   await edit.getByLabel('Department',{exact:true}).selectOption('HRMD');
   // Measure the settled dialog: a single sample on a slow CI runner can land mid-layout.
   await expect.poll(async()=>{const box=await edit.boundingBox();return !!box&&box.y>=0&&box.y+box.height<=viewport.height;},
    {message:'Edit User dialog fits inside the viewport'}).toBe(true);
   await page.screenshot({path:`test-results/user-edit-fields-${viewport.width}.png`});
   const saved=page.waitForResponse(r=>r.url().endsWith(`/users/${primaryId}`)&&r.request().method()==='PUT');
   await edit.getByRole('button',{name:'Save',exact:true}).click();expect((await saved).status()).toBe(200);await expect(edit).toBeHidden();
   await page.reload();await expect(row(username)).toContainText(email);await expect(row(username)).toContainText('HRMD');
   const primaryAfterEdit=(await readUsers()).find((item:{id:string})=>item.id===primaryId);
   expect(primaryAfterEdit.role).toBe('EMPLOYEE');expect(await readProfile()).toEqual(profileBefore);
   await row(username).getByRole('button',{name:'Edit',exact:true}).click();
   await edit.getByLabel('Role',{exact:true}).selectOption('HOD');
   const extra=page.getByRole('dialog',{name:'Create Role Account',exact:true});
   await expect(extra.getByLabel('Username',{exact:true})).toHaveValue(`${username}.hod`);
   await extra.getByLabel('Department',{exact:false}).selectOption('HRMD');
   const roleCreated=page.waitForResponse(r=>r.url().endsWith('/users')&&r.request().method()==='POST');
   await extra.getByRole('button',{name:'Create Role Account',exact:true}).click();const response=await roleCreated;
   expect(response.status()).toBe(201);expect(response.request().postDataJSON().account_employee_id).toBe(employeeId);
   const result=await response.json();expect(result.user.accountEmployeeId).toBe(employeeId);
   await expect(page.getByRole('dialog',{name:'Akun berhasil dibuat'})).toBeVisible();await page.getByRole('button',{name:'Selesai',exact:true}).click();
   await page.reload();await row(`${username}.hod`).getByRole('button',{name:'Edit',exact:true}).click();
   await edit.getByLabel('Email',{exact:true}).fill(`role.${suffix}@example.invalid`);await edit.getByLabel('Role',{exact:true}).selectOption('GA');
   const roleSaved=page.waitForResponse(r=>r.url().endsWith(`/users/${result.user.id}`)&&r.request().method()==='PUT');
   await edit.getByRole('button',{name:'Save',exact:true}).click();expect((await roleSaved).status()).toBe(200);await expect(edit).toBeHidden();
   await page.reload();await expect(row(`${username}.hod`)).toContainText('GA');await expect(row(`${username}.hod`)).toContainText(`role.${suffix}@example.invalid`);
   const usersAfter=await readUsers();expect(usersAfter.length).toBe(countBefore+1);
   expect(usersAfter.find((item:{id:string})=>item.id===primaryId)).toEqual(primaryAfterEdit);expect(await readProfile()).toEqual(profileBefore);
  }finally{
   const cleanup=await page.request.post('/api/employee-management',{headers,data:{action:'set_active',operationKey:crypto.randomUUID(),employeeId,isActive:false,remarks:'Isolated Edit User browser fixture complete'}});
   expect(cleanup.status()).toBe(200);
  }
 });
}
