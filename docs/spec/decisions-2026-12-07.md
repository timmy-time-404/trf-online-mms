# Keputusan pemilik proyek — 7 Desember 2026

Keputusan untuk memasukkan data karyawan asli dari HR (110 karyawan, 6 department).

| No. | Topik | Keputusan |
|---|---|---|
| D17 | Password awal | **Employee ID** (sama dengan username), menggantikan tanggal lahir (Q3b). Berlaku untuk onboarding, reset password HR, dan import. Tetap wajib diganti saat login pertama dan kedaluwarsa setelah 7 hari kalau belum dipakai. Tanggal lahir menjadi opsional dan hanya disimpan |
| D18 | Roster dari grade | Roster mengikuti grade interval: GM, Sr Manager, Manager = **4:2**; Asst Manager = **5:2**; Supervisor = **6:2**; Officer = **8:2**; Non-Staff = **10:2** |
| D19 | Site dan D1 | Import hanya memasang roster. Site dan D1 diisi HR nanti lewat Employee Management > Edit, yang membuat cycle pertama |
| D20 | Akun approver | Karyawan yang menjadi ADMIN_DEPT, HOD, HR, PM, atau GA mendapat **dua akun** dengan email yang sama: akun EMPLOYEE (username = Employee ID) untuk TRF miliknya sendiri, dan akun role `<employee_id>.<role>` (misalnya `1234567.hod`). Role ditentukan HR di kolom `app_role` template. Akun role terikat ke karyawannya lewat username: ikut nonaktif, ikut direset HR, dan memakai verifikasi WhatsApp nomor karyawan. Reaktivasi karyawan hanya mengaktifkan akun EMPLOYEE |

Karena Employee ID mudah diketahui, nomor WhatsApp dari data HR diverifikasi **sebelum** password awal boleh diganti (Q6b), oleh setiap akun karyawan itu sendiri (akun EMPLOYEE dan `<employee_id>.<role>` masing-masing), dan `PHONE_VERIFICATION=required` harus aktif sebelum import produksi.
