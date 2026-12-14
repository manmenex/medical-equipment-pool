# คู่มือติดตั้งเครื่อง CES-BCM ทีละขั้น (ติดตั้ง อัปเดต ย้อนกลับ)

เอกสารนี้อธิบายสคริปต์ `setup-ces-bcm.ps1` และ `update-online.ps1`
(อยู่ใน `deployment/local-staging/`) สำหรับเครื่อง Windows 11 Pro ของหน่วยงาน
ชื่อ CES-BCM (i5-8500, RAM 8 GB, Docker Desktop แบบ Linux containers)

> **ข้อจำกัดที่ต้องรู้ก่อน**
> - เอกสารและสคริปต์นี้ **ไม่ได้ยืนยันว่าระบบพร้อมใช้งานจริง (production-ready)**
>   และ **ไม่ได้พิสูจน์เป้าหมาย RPO** การสำรองข้อมูลรายชั่วโมงเป็นเพียงกลไก
>   ต้องสังเกตผลจริงต่อเนื่องจึงจะอ้างได้
> - สคริปต์ผ่านการทดสอบอัตโนมัติด้วยตัวจำลอง (mock) เท่านั้น ยังไม่เคยรันบนเครื่อง
>   Windows จริง ให้ตรวจผลแต่ละขั้นด้วยตาเสมอ
> - **การนำขึ้นใช้งานจริงเป็นการตัดสินใจของ Owner** ระบบไม่อัปเดตตัวเอง
>   ไม่มีการตั้งเวลาอัปเดตอัตโนมัติ

## 1. สิ่งที่ต้องเตรียม

| รายการ | หมายเหตุ |
|---|---|
| เครื่อง Windows 11, บัญชีที่เป็น Administrator | RAM 8 GB, ที่ว่างดิสก์ 15 GB ขึ้นไป |
| อินเทอร์เน็ต (ครั้งแรก) | ถ้าไม่มี ให้ใช้ ZIP จาก USB (ข้อ 6) |
| PowerShell 7 | ถ้าเปิดด้วย PowerShell 5.1 สคริปต์จะพิมพ์คำสั่งติดตั้งให้ |
| ไฟล์ซอร์สโค้ด | GitHub > Code > Download ZIP แล้วแตกไฟล์ไว้ที่ใดก็ได้ (เช่น Desktop) |
| ไฟล์ CSV หอผู้ป่วย / หมวดอุปกรณ์ (ถ้ามี) | ข้อ 8.5 ของคู่มือ Local Staging; ไม่เก็บใน repository จะวางไว้ที่โฟลเดอร์รากของ repo ข้าง `README` ก็ได้ แต่ตอนสั่งรันให้ใส่ **path เต็ม** เสมอ เช่น `C:\Users\<ชื่อ>\Desktop\medical-equipment-pool\wards.csv` |
| OAuth client ID/secret ของ Google Drive (ถ้าจะตั้งสำรองข้อมูลไป Drive) | `PR24_BACKUP_RESTORE_RUNBOOK.md` ข้อ 12.2 |
| รหัสผ่าน Windows ของบัญชีที่ใช้รันงานสำรองข้อมูล | ใช้ตอนลงทะเบียน Task Scheduler เท่านั้น |

ไม่ต้องมี GitHub token (repository เป็น public) **ห้ามส่งรหัสผ่านหรือ token ให้ใคร
หรือเขียนลงไฟล์**

## 2. ลำดับการรัน (ติดตั้งครั้งแรก)

### 2.0 Windows บล็อกสคริปต์และไฟล์ที่ดาวน์โหลดมา (ทำก่อนทุกครั้งที่แตก ZIP ใหม่)

ไฟล์ที่ดาวน์โหลดจากอินเทอร์เน็ตจะถูกติดเครื่องหมาย "บล็อก" ทำให้ PowerShell ไม่ยอมรันสคริปต์
(ขึ้นข้อความว่า running scripts is disabled / is not digitally signed) แก้ได้ดังนี้
(มีผลเฉพาะหน้าต่างนี้ ไม่แก้ค่าถาวรของเครื่อง):

1. เปิด **PowerShell 7 แบบ Run as administrator**
2. เข้าโฟลเดอร์ `deployment\local-staging` ของโฟลเดอร์ที่แตก ZIP แล้วรันสองคำสั่งนี้:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
Get-ChildItem -Path ..\.. -Recurse -File | Unblock-File
```

คำสั่งแรกอนุญาตให้รันสคริปต์ในหน้าต่างนี้เท่านั้น คำสั่งที่สองปลดบล็อกไฟล์ทุกไฟล์ใน repository
(`..\..` คือโฟลเดอร์รากของ repository) ถ้าเปิดหน้าต่างใหม่ต้องรันคำสั่งแรกซ้ำ

### 2.1 รันสคริปต์

เปิด **PowerShell 7 แบบ Run as administrator** แล้วเข้าโฟลเดอร์ที่แตก ZIP:

```powershell
cd <โฟลเดอร์ที่แตก ZIP>\deployment\local-staging
.\setup-ces-bcm.ps1
```

ตัวเลือกที่พบบ่อย:

```powershell
# ระบุเวอร์ชัน (tag หรือ commit SHA) แทนค่าเริ่มต้น
.\setup-ces-bcm.ps1 -Version v1.0.0

# พร้อมโหลดข้อมูลหลัก
.\setup-ces-bcm.ps1 -WardsCsv D:\wards.csv -CategoriesCsv D:\categories.csv

# ไม่มีอินเทอร์เน็ต: ใช้ ZIP ของ commit ที่ระบุ
.\setup-ces-bcm.ps1 -SourceZip D:\mep.zip -Version <commit-sha>
```

ค่าเริ่มต้น: ติดตั้งที่ `C:\MEP\app` และบันทึกความคืบหน้าที่ `C:\MEP\setup-state.json`
ถ้าเวอร์ชันไม่ระบุ สคริปต์จะเลือก commit ล่าสุดของ branch หลักที่ **ตรวจสอบแล้วว่าผ่าน**:
CI ของโปรเจกต์รันเฉพาะบน pull request ดังนั้น commit บน branch หลักมักไม่มี check ของตัวเอง
สคริปต์จึงหา pull request ที่ถูก **squash merge** เป็น commit นั้นพอดี (merge commit ตรงกัน)
และรับก็ต่อเมื่อ checks ของ commit ปลายทาง (head) ของ PR นั้น **ผ่านทั้งหมด** ถ้าตรวจไม่ได้
หรือถาม GitHub ไม่ได้ ต้องระบุ `-Version` เอง (สคริปต์เรียก GitHub แบบไม่ใช้ token
ไม่เกิน 26 ครั้งต่อการรัน จากโควตา 60 ครั้งต่อชั่วโมง)

**รันซ้ำด้วย `-Version` คนละเวอร์ชัน** หลังขั้น source เสร็จแล้ว: สคริปต์จะทำขั้น source ใหม่ให้เป็นเวอร์ชันที่ขอ
(fetch, ตรวจ, checkout แบบ detached) และ **ปฏิเสธถ้า working tree มีการแก้ไขค้าง** ไม่ต้องสลับเวอร์ชันด้วยมือ
สรุปท้ายสคริปต์แสดงเวอร์ชันจริงที่อยู่ในโฟลเดอร์ติดตั้ง (`git rev-parse HEAD`) และเวอร์ชันก่อนหน้าที่ใช้กับ
`update-online.ps1 -Rollback` ถูกบันทึกให้ตรงกัน การเปลี่ยนขั้น source ไม่ได้เปลี่ยน container ที่รันอยู่ ให้ใช้
`update.ps1` (หรือ `update-online.ps1`) เพื่อนำโค้ดใหม่ไปใช้

ขั้นตอนที่สคริปต์ทำ (รันซ้ำได้ จะเริ่มต่อจากขั้นที่ยังไม่เสร็จ):

1. **preflight** ตรวจ Windows 11, สิทธิ์ Administrator, PowerShell 7, RAM, ที่ว่างดิสก์
2. **prerequisites** ตรวจ Docker Desktop และ Git ถ้าไม่มีจะ **ถามยืนยัน** ก่อนติดตั้งด้วย
   `winget install -e --id Docker.DockerDesktop` / `Git.Git` และเปิด WSL2
   แล้ว **หยุดให้คุณรีสตาร์ต Windows** (หรือเปิด PowerShell ใหม่) จากนั้นรันคำสั่งเดิมอีกครั้ง
3. **source** clone จาก `https://github.com/manmenex/medical-equipment-pool.git`
   ไปที่ `C:\MEP\app` และ checkout เวอร์ชันที่เลือก (บันทึกเวอร์ชันที่ติดตั้ง)
4. **install** รัน `install.ps1` เดิม จะถาม LAN URL, port และข้อมูลผู้ดูแลระบบ
   (รหัสผ่านชั่วคราวแสดงครั้งเดียวโดย backend ดูข้อ 2.2)
5. **masterdata** ถ้าระบุ CSV ครบทั้งสองไฟล์ จะรัน `load-master-data.ps1 -Apply`
   ถ้าไม่ระบุ จะข้าม (ทำภายหลังได้)
6. **drive** ตั้งค่า Google Drive (`drive-backup.ps1 -Setup`): จะได้ URL และรหัส
   ให้เปิดบนอุปกรณ์ใดก็ได้ ล็อกอินด้วยบัญชี Gmail ของหน่วยงานแล้วกดอนุญาต
7. **schedule** ลงทะเบียนงานสำรองข้อมูลทุกชั่วโมง (`schedule-backup.ps1 -Install`)
   Windows จะถามรหัสผ่าน ส่งตรงให้ Task Scheduler สคริปต์ไม่เห็น ไม่เก็บ ไม่พิมพ์
   ต้องเป็น **รหัสผ่านเต็มของบัญชี Windows** (ถ้าเข้าเครื่องด้วยอีเมล คือรหัสผ่านของบัญชี Microsoft)
   **ไม่ใช่ PIN**
8. **final** แสดง `status.ps1`, LAN URL และสรุปสิ่งที่เสร็จ/ค้างอยู่ (PENDING)

สคริปต์ **ไม่ลบข้อมูล ไม่ลบ volume ไม่ลบ backup ไม่ลบ `.env`** และไม่เคยรัน
`docker compose down -v`

### 2.1.1 โหลดรายการอุปกรณ์ของ Pool จากไฟล์ Excel (ทำหลังโหลดข้อมูลหลัก)

ใช้ไฟล์ส่งออกของโรงพยาบาล (`.xlsx`, `.xlsm`, `.xltx` หรือ `.xltm`) **ห้ามเก็บไว้ใน repository** ต้องโหลดหมวดอุปกรณ์
(`load-master-data.ps1`) ให้เสร็จก่อน เพราะคอลัมน์ "ชื่อเครื่องมือ" ต้องตรงกับชื่อหมวดที่มีอยู่แล้ว และใช้ **path เต็ม** เสมอ

```powershell
.\load-equipment.ps1 -PoolFile C:\data\pool.xltx           # ทดลอง (dry-run) ไม่เขียนข้อมูล
.\load-equipment.ps1 -PoolFile C:\data\pool.xltx -Apply    # เขียนจริง (transaction เดียว, audit 1 รายการ)
.\load-equipment.ps1 -PoolFile C:\data\pool.xltx -Apply -UpdateExisting   # แก้ยี่ห้อ/รุ่น/S/N/Asset ID/Item No ของรายการที่มีอยู่
```

ถ้าขึ้น `INPUT ERRORS` (ชื่อหมวดไม่ตรง, BCM หรือ Item No ซ้ำ, สถานะไม่รู้จัก, หัวตารางขาด) จะไม่มีการเขียนข้อมูล ให้แก้ไฟล์แล้วรันใหม่
รายละเอียดดูข้อ 8.5.1 ของคู่มือ Local Staging

> **หมายเหตุก่อนใช้งานจริง (ตามการตัดสินใจของ Owner):** รายการที่ทำเครื่องหมาย "ยังไม่ส่งคืน" จะถูกโหลดเป็นสถานะ **พร้อมใช้ (available)**
> เจ้าหน้าที่ **ห้ามจ่ายอุปกรณ์ที่ไม่ได้อยู่บนชั้นจริง** และการยืมที่เกิดก่อนเริ่มใช้ระบบ **รับคืนในระบบไม่ได้**
> เมื่ออุปกรณ์นั้นถูกส่งคืน ไม่ต้องบันทึกอะไรในระบบ

### 2.2 ตอน install.ps1 ถามข้อมูล และรหัสผ่านผู้ดูแลระบบครั้งเดียว

- **ลำดับข้อความอาจสลับ**: ข้อความที่ถามอาจโผล่ **เหนือ** บรรทัดผลลัพธ์อื่นที่ยังไม่แสดง
  ไม่ต้องตกใจ ให้พิมพ์ตามลำดับที่ install.ps1 ถาม คือ
  **รหัสพนักงาน (employee code) → อีเมล (email) → ชื่อ-นามสกุล (full name)** ของผู้ดูแลระบบ
  (ก่อนหน้านั้นจะถาม LAN URL และ port ซึ่งกด Enter เพื่อใช้ค่าในวงเล็บได้)
- **รหัสผ่านชั่วคราวของผู้ดูแลระบบแสดงครั้งเดียว** หลังข้อความ `Administrator created.`
  และอาจเลื่อนหายไปเพราะมีข้อความตามมาอีกมาก ให้กด **Ctrl+Shift+F** ในหน้าต่าง Terminal
  แล้วค้นคำว่า `temporary password` เพื่อหาบรรทัดนั้น จดไว้ในที่ปลอดภัยทันที
  แล้วเปลี่ยนรหัสผ่านเมื่อเข้าระบบครั้งแรก **อย่าส่งต่อทางแชต/อีเมล และอย่าเก็บในไฟล์**
  ถ้าไม่ทันเห็น ให้ปรึกษาผู้ดูแลระบบเรื่องการตั้งรหัสผ่านใหม่ อย่าแก้ฐานข้อมูลเอง

### 2.3 กุญแจเข้ารหัส HN คนไข้ (`HN_ENCRYPTION_KEY`) — สำคัญมาก

ระบบเก็บ HN คนไข้ (ถ้าเจ้าหน้าที่ใส่) แบบ **เข้ารหัสในฐานข้อมูล** ด้วยกุญแจในไฟล์ `.env`

- `install.ps1` และ `update.ps1` **สร้างกุญแจสุ่มให้เองอัตโนมัติ** ถ้า `.env` ยังไม่มี และ **ไม่เขียนทับกุญแจเดิม และไม่แสดงกุญแจบนหน้าจอหรือใน log** (ไม่ต้องทำอะไรเพิ่ม)
- **ถ้ากุญแจหาย HN ที่บันทึกไว้ทั้งหมดจะอ่านไม่ได้ตลอดไป** (ไม่มีทางกู้คืน) ระบบส่วนอื่นยังใช้งานได้ตามปกติ แต่ปุ่ม "แสดง HN" จะแจ้งว่าใช้งานไม่ได้ และการบันทึก HN ใหม่จะถูกปฏิเสธจนกว่าจะตั้งกุญแจ
- ไฟล์ backup ของฐานข้อมูลมี **เฉพาะข้อความที่เข้ารหัสแล้ว** ไม่มีกุญแจ ดังนั้นต้อง **สำรองไฟล์ `.env` แยกต่างหาก** (`C:\MEP\app\deployment\local-staging\.env`) เก็บในที่ปลอดภัยคนละที่กับ backup ฐานข้อมูล และห้ามส่งผ่านแชต/อีเมล/git
- ตอนกู้คืนฐานข้อมูลบนเครื่องใหม่ ต้องใช้ `.env` เดิม (กุญแจเดิม) จึงจะอ่าน HN เดิมได้
- ห้ามเปลี่ยนค่า `HN_ENCRYPTION_KEY` เองเมื่อมี HN ในระบบแล้ว (ถ้าต้องหมุนกุญแจ ให้ใส่กุญแจใหม่นำหน้าคั่นด้วยจุลภาค แล้วตามด้วยกุญแจเดิม: `ใหม่,เดิม`)

### การเปิดระบบอัตโนมัติหลังไฟดับ (ทางเลือก)

สคริปต์แสดงขั้นตอนให้เท่านั้น ไม่ได้เปลี่ยนค่าใด ๆ:

- **Docker Desktop** > Settings > General > ติ๊ก **Start Docker Desktop when you sign in to your computer**
  (ถ้าไม่ติ๊ก หลังไฟดับ/รีสตาร์ต ระบบและการสำรองข้อมูลจะไม่ทำงานจนกว่าจะเปิด Docker เอง)
- (ถ้า Owner เห็นชอบ) ตั้ง auto sign-in ด้วย `netplwiz` หรือ Sysinternals Autologon
  ข้อควรระวัง: ใครเปิดเครื่องได้ก็ใช้บัญชีนั้นได้ ควรตั้งเครื่องในห้องควบคุม

### Firewall สำหรับเครื่องอื่นใน LAN

สคริปต์ **ไม่สร้างกฎ firewall ให้เอง** แต่ตอนสรุปท้ายสคริปต์จะตรวจหากฎชื่อ `MEP Web (TCP <port>)`
ถ้ายังไม่มีจะพิมพ์คำสั่งให้คัดลอก ใน PowerShell 7 แบบ Administrator:

```powershell
New-NetFirewallRule -DisplayName "MEP Web (TCP 80)" -Direction Inbound -Protocol TCP -LocalPort 80 -Action Allow -Profile Private,Domain
```

(ถ้าใช้ port อื่น ให้เปลี่ยนเลข port ทั้งในชื่อและ `-LocalPort`) กฎนี้ใช้กับเครือข่ายโปรไฟล์ Private/Domain เท่านั้น
จึงต้องตั้งเครือข่าย Wi-Fi ของเครื่องเป็น **Private**: Settings > Network & internet > Wi-Fi > (ชื่อเครือข่าย)
> Network profile type > **Private network** ถ้าเป็น Public เครื่องอื่นจะเข้าไม่ได้ ดูข้อ 2.5 ของคู่มือ Local Staging

## 3. อัปเดตผ่านอินเทอร์เน็ต (Owner เป็นผู้สั่งเท่านั้น)

> D45: ผู้ดูแลระบบ (administrator) กดปุ่ม "อัพเดทระบบ" ในหน้าตั้งค่าได้ (ถือเป็นการอนุมัติ Production GO ของเวอร์ชันนั้นที่ Owner มอบหมาย) โดย agent บนเครื่องโฮสต์จะรัน `update-online.ps1` ให้ ติดตั้งครั้งเดียวตามข้อ 8.6 ของ `PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md` ห้ามใช้ `update.ps1` เพื่อรีสตาร์ต คำสั่งด้านล่างยังใช้ได้เมื่อต้องรันด้วยมือ

```powershell
cd C:\MEP\app\deployment\local-staging
.\update-online.ps1 -Version v1.1.0      # tag หรือ commit SHA
```

ลำดับ: fetch จาก repository public > ตรวจว่ามี commit นั้นจริง และ GitHub checks
ผ่านทั้งหมด (ข้ามได้ด้วย `-Force` ซึ่งเป็นการตัดสินใจของ Owner) > **ปฏิเสธถ้า
working tree มีการแก้ไขค้างอยู่** > checkout แบบ detached > รัน `update.ps1`
(สำรองข้อมูลและตรวจสอบก่อนเสมอ "ไม่มี backup = ไม่อัปเดต") > บันทึกเวอร์ชันที่ติดตั้ง
และเวอร์ชันก่อนหน้า (`.version-history.json`)

ถ้า `update.ps1` ล้มเหลว โค้ดจะค้างที่เวอร์ชันใหม่ แต่ไม่มีการลบข้อมูล: รันคำสั่งเดิมซ้ำ
หรือใช้ `-Rollback` เพื่อกลับไปเวอร์ชันล่าสุดที่ใช้ได้

### 3.1 อัปเดตเร็วขึ้นด้วย image ที่ CI สร้างไว้ล่วงหน้า (ทางเลือก, ตั้งค่าครั้งเดียว)

ปกติ `update.ps1` ต้อง build image backend/frontend บนเครื่องเอง (ประมาณ 3.5 นาที จากทั้งหมด
ประมาณ 5 นาที) แต่ GitHub Actions (workflow `Prebuilt images (GHCR)`) สร้างและ push image
ของทุก commit บน branch หลักไว้ที่ `ghcr.io/manmenex/medical-equipment-pool-backend` และ
`...-frontend` โดยใช้ tag เป็น commit SHA เต็ม 40 ตัวอักษร ถ้าเครื่องนี้ดึง (pull) image
ของ SHA ที่จะอัปเดตได้ สคริปต์จะใช้ image นั้นแทนการ build ถ้าดึงไม่ได้ (package ยังเป็น private และยังไม่ได้ login,
ไม่มีอินเทอร์เน็ต, CI ยัง build ไม่เสร็จ, อัปเดตจาก ZIP ที่ไม่มี SHA เต็ม) สคริปต์จะ **build บนเครื่องเหมือนเดิมโดยอัตโนมัติ**
การอัปเดตไม่ล้มเหลวเพราะดึง image ไม่ได้ ลำดับ backup > stop > migrate > start ไม่เปลี่ยน

**วิธีหลัก (แนะนำ): ตั้ง package เป็น Public ครั้งเดียว แล้วไม่ต้อง login บนเครื่องนี้เลย**

image มีเฉพาะซอร์สโค้ดของ repository (ซึ่งเป็น public อยู่แล้ว) กับ build arg ที่ไม่ใช่ความลับ
(`APP_VERSION` = commit SHA และ `APP_BUILD_TIME`) ไม่มี `.env`, รหัสผ่านหรือกุญแจใดๆ ฝังอยู่
(ความลับทั้งหมดอยู่ใน `.env` บนเครื่องและส่งเข้า container ตอนรันเท่านั้น) จึงตั้งเป็น Public ได้อย่างปลอดภัย

1. หลังจาก workflow `Prebuilt images (GHCR)` รันครั้งแรกสำเร็จ ให้ Owner เข้า GitHub > โปรไฟล์/องค์กร >
   Packages > `medical-equipment-pool-backend` > Package settings > Danger Zone >
   **Change visibility > Public** แล้วทำซ้ำกับ `medical-equipment-pool-frontend`
2. จบ ไม่ต้องทำอะไรบนเครื่อง Windows: `docker pull` จะทำงานแบบไม่ต้อง login

**ทางเลือก: คงเป็น private package แล้ว login ครั้งเดียวด้วย token ของ Owner**

1. บน GitHub (บัญชีของ Owner): Settings > Developer settings > Personal access tokens >
   Tokens (classic) > Generate new token (classic) ติ๊ก **เฉพาะ `read:packages`** ตั้งวันหมดอายุ
   แล้วคัดลอก token ไว้ชั่วคราว
2. บนเครื่องนี้ เปิด PowerShell 7 (ผู้ใช้เดียวกับที่รันสคริปต์อัปเดต) แล้วรัน:

```powershell
docker login ghcr.io -u <GitHub-username-ของ-Owner>
# เมื่อถาม Password ให้วาง token (ไม่แสดงบนจอ) แล้วกด Enter
```

3. ต้องขึ้น `Login Succeeded` Docker Desktop เก็บ credential ไว้ใน Windows Credential Manager
   ของผู้ใช้นั้น ไม่ใช่ใน repository

ถ้า `docker pull` ยังถูกปฏิเสธทั้งที่ login แล้ว: ที่หน้า Package settings ของแต่ละ package
เชื่อมกับ repository นี้ (Manage Actions access / Add repository) และตรวจว่าบัญชีของ Owner
มีสิทธิ์อ่าน package นั้น มิฉะนั้นระบบจะ build บนเครื่องแทน (ไม่เสียหาย แค่ช้ากว่า)

ข้อควรระวัง:
- **ห้ามวาง token ในแชท, ในไฟล์ใน repository, ในไฟล์ `.env` หรือใน log** และห้ามส่งให้ผู้อื่น
- ถ้า token หมดอายุหรือถูกเพิกถอน การอัปเดตจะกลับไป build บนเครื่องเองอัตโนมัติ (ช้าลงแต่ปลอดภัย)
  สร้าง token ใหม่แล้วรัน `docker login ghcr.io` ซ้ำ; ออกจากระบบด้วย `docker logout ghcr.io`
- ระหว่างอัปเดตสคริปต์จะแสดง/บันทึกว่าใช้ทางไหน (`images: prebuilt` หรือ `images: built`)
  และเวลาแต่ละขั้น (pull/build, backup, stop, migrate, start) ในบรรทัด `[timing]`
- ไม่มีขั้นตอนไหนใช้ `docker compose down -v` และไม่มีการลบ volume ข้อมูล

## 4. อัปเดตผ่าน USB (ไม่มีอินเทอร์เน็ต)

1. บนเครื่องที่มีอินเทอร์เน็ต: ไปหน้า commit ที่ต้องการบน GitHub > Code > Download ZIP
   (จดตัวอักษร commit SHA ไว้) แล้วคัดลอกใส่ USB
2. ที่ CES-BCM:

```powershell
.\update-online.ps1 -SourceZip E:\mep-<sha>.zip -Version <commit-sha>
```

สคริปต์อ่าน commit SHA จากตัว ZIP เองและเทียบกับ `-Version` ถ้าไม่ตรงหรืออ่านไม่ได้
จะปฏิเสธ ถ้าไม่ใส่ `-Version` จะเตือนว่า ZIP ไม่ได้รับการตรวจสอบ ออฟไลน์ตรวจ GitHub
checks ไม่ได้ จากนั้นสคริปต์ **แทนที่เฉพาะโค้ด** (คง `.env`, backups, logs, secrets) แล้วรัน
`update.ps1` ZIP ที่เก่ากว่าเวอร์ชันที่ติดตั้ง (มี migration น้อยกว่า) จะถูกปฏิเสธ

## 5. ย้อนกลับเวอร์ชัน (Rollback)

```powershell
.\update-online.ps1 -Rollback
```

- ย้อน **เฉพาะโค้ด** ไปเวอร์ชันก่อนหน้า แล้วรัน `update.ps1` (มี backup ก่อนเสมอ)
- **ไม่มีการ downgrade ฐานข้อมูลอัตโนมัติ** ถ้าเวอร์ชันใหม่เพิ่ม migration ที่เวอร์ชันเก่าไม่มี
  สคริปต์จะ **ปฏิเสธ** พร้อมรายชื่อ migration
- ถ้า Owner ตัดสินใจแล้วจริง ๆ ให้เพิ่ม `-ConfirmMigrationRollback` (ต้องมี backup ที่ตรวจสอบแล้ว):
  สคริปต์จะสลับโค้ดอย่างเดียว **ไม่รัน `update.ps1`** และพิมพ์ขั้นตอนกู้คืนฐานข้อมูล
  ซึ่งต้องทำด้วยมือโดย Owner กำกับตาม `PR24_BACKUP_RESTORE_RUNBOOK.md` ข้อ 12.6
  (ซ้อมก่อนด้วย `.\restore.ps1 -Backup <ไฟล์> -KeepRehearsalDatabase`)
  ไม่มีคำสั่งเดียวที่ restore ทับฐานข้อมูลจริง โดยตั้งใจ

## 6. แก้ปัญหาเบื้องต้น

| อาการ | ทำอย่างไร |
|---|---|
| ขึ้น running scripts is disabled / not digitally signed / ถูกบล็อก | ทำตามข้อ 2.0 (`Set-ExecutionPolicy -Scope Process ...` และ `Unblock-File`) ในหน้าต่าง Administrator เดียวกับที่จะรันสคริปต์ |
| ข้อความถามของ install.ps1 โผล่เหนือบรรทัดอื่น | ปกติ พิมพ์ตามลำดับ employee code → email → full name (ข้อ 2.2) |
| สรุปแสดงเวอร์ชันที่ติดตั้งไม่ตรงกับที่ต้องการ | รันซ้ำด้วย `-Version <เวอร์ชันที่ต้องการ>` สคริปต์จะทำขั้น source ใหม่ให้ (ข้อ 2.1) |
| เปิดด้วย PowerShell 5.1 แล้วสคริปต์หยุด | รัน `winget install -e --id Microsoft.PowerShell` แล้วเปิด "PowerShell 7" แบบ Administrator |
| Preflight ไม่ผ่าน | แก้ตามรายการที่แสดง (สิทธิ์ Admin, RAM, ที่ว่างดิสก์) แล้วรันซ้ำ |
| หยุดที่ prerequisites หลังติดตั้ง Docker/Git | รีสตาร์ต Windows หรือเปิด PowerShell ใหม่ เปิด Docker Desktop จนขึ้น Engine running แล้วรันคำสั่งเดิม |
| Could not query GitHub / None of the newest ... is verified green | ระบุ `-Version <tag หรือ sha>` เอง หรือใช้ `-SourceZip` |
| ... does not have all GitHub checks green | เลือกเวอร์ชันอื่น; ใช้ `-Force` ต่อเมื่อ Owner ตัดสินใจแล้ว |
| has local changes | มีไฟล์ในโฟลเดอร์ซอร์สถูกแก้ อย่าลบเอง แจ้งผู้ดูแลระบบ |
| ลืมรหัสผ่านผู้ดูแลระบบ / บัญชีถูกล็อก (ปกติระบบ**ปิด**การล็อกบัญชีไว้ ไม่มีการล็อกเพราะใส่ผิด; ถ้าเปิดใช้เอง: ใส่ผิด 5 ครั้ง ล็อก 10 นาที — เปิดโดยใส่ `LOGIN_LOCKOUT_ENABLED=true` ในไฟล์ `.env` แล้วรัน update/start; ต้องเปิดก่อนเปิดให้เข้าจากภายนอก) | บนเครื่องนี้ เปิด PowerShell 7 แบบ Administrator: `cd C:\MEP\app\deployment\local-staging` แล้ว `.\reset-password.ps1 -EmployeeCode ADMIN001` ระบบแสดงรหัสผ่านชั่วคราวครั้งเดียว (ไม่บันทึกลง log) ปลดล็อกบัญชี และบังคับตั้งรหัสใหม่ตอน login ห้ามส่งรหัสนี้ให้ใคร |
| อยากเริ่มขั้นตอนใหม่ / ล้างการ resume | ไฟล์ความคืบหน้าอยู่ที่ `C:\MEP\setup-state.json` (โฟลเดอร์แม่ของ `-InstallDir`) เปลี่ยนชื่อไฟล์นี้ (เช่น เป็น `setup-state.old.json`) แล้วรัน `setup-ces-bcm.ps1` ใหม่ ขั้นตอนจะเริ่มจากต้น แต่ install.ps1 และ clone รันซ้ำได้อย่างปลอดภัย ข้อมูล backup และ `.env` ไม่ถูกลบ |
| แทนที่โค้ดจาก ZIP ล้มเหลวกลางทาง | สคริปต์ย้อนไฟล์เดิมกลับให้เอง; ถ้าแจ้งว่ากู้คืนไม่ครบ ไฟล์เดิมอยู่ในโฟลเดอร์ `.mep-old-*` ข้างโฟลเดอร์ติดตั้ง อย่าลบ แจ้งผู้ดูแลระบบ; โฟลเดอร์ `.mep-staging-*`/`.mep-peek-*` ที่ค้างลบได้ภายหลัง |
| state file unreadable | ไฟล์ `C:\MEP\setup-state.json` เสีย ให้เปลี่ยนชื่อไฟล์แล้วรันซ้ำ (สิ่งที่ติดตั้งแล้วไม่ถูกแตะ) |
| งานสำรองข้อมูลรายชั่วโมงขึ้น Last result `0x80070002` (2147942402, file not found) | งานชี้ไปที่ pwsh แบบ Microsoft Store (`C:\Program Files\WindowsApps\Microsoft.PowerShell_...`) ซึ่งเปลี่ยนพาธทุกครั้งที่ Store อัปเดตและ Task Scheduler เปิดไม่ได้เมื่อไม่มีใคร login: รัน `winget install --id Microsoft.PowerShell --source winget` (ลงที่ `C:\Program Files\PowerShell\7`) แล้วเปิด PowerShell 7 ใหม่ รัน `.\schedule-backup.ps1 -Install` ซ้ำ และ `.\schedule-backup.ps1` เพื่อตรวจว่าไม่มีคำเตือน |
| install/drive/schedule ล้มเหลว | อ่านข้อความ ERROR/ACTION แล้วรันคำสั่งเดิมซ้ำ ขั้นที่เสร็จแล้วจะไม่ทำซ้ำ |
| อย่างอื่น | ดูข้อ 8 ของ `PR24_LOCAL_STAGING_INSTALLATION_RUNBOOK.md` และ **อย่าแก้ฐานข้อมูลหรือ Docker volume เอง** |

## 7. สิ่งที่ยังไม่ได้ตรวจบนเครื่องจริง

winget/Docker Desktop/WSL2 บน Windows 11 จริง, การคัดลอกไฟล์ตอนแทนที่โค้ดจาก ZIP,
การลงทะเบียน Task Scheduler ด้วยรหัสผ่าน และ OAuth device flow ของ Google
ต้องให้ Owner ตรวจและบันทึกผลระหว่างติดตั้งครั้งแรก

## 8. (เฉพาะช่วง DEMO) ซิงก์ข้อมูลจาก Google Sheet เดิมของทีม Pool

ใช้เฉพาะช่วงทดลอง/เดโมเท่านั้น (Governance 2026-10-21 ใน `docs/DECISION_LOG.md`)
ระบบจะ **อ่านอย่างเดียว** จากชีต "บันทึกข้อมูล Equipment Pool" (แท็บ "ข้อมูลส่งเครื่องมือ"
และ "ข้อมูลรับเครื่องมือ") แล้วบันทึกเป็นรายการส่ง/รับผ่านขั้นตอนปกติของระบบ
ไม่เขียนกลับไปที่ชีต ไม่เรียก N Smart ไม่นำเข้าหมายเหตุ ไม่เก็บชื่อผู้ใช้ฝั่งหอผู้ป่วย
(คอลัมน์ "ชื่อ (User)") และแถวที่มีตัวเลขคล้าย HN จะถูกข้ามและรายงาน
**ปิดฟีเจอร์นี้ก่อน Go-Live ทุกครั้ง** (ข้อ 8.5)

ค่าเริ่มต้นคือ **ปิด** ระบบไม่เชื่อมชีตจนกว่าจะรันสคริปต์ในข้อ 8.3

### 8.1 เตรียมฝั่ง Google (Owner)

1. แชร์ชีตให้บัญชี service account `nsmart-reader@bcm-nsmart-realtime.iam.gserviceaccount.com`
   สิทธิ์ **Viewer** เท่านั้น
2. นำไฟล์คีย์ JSON ของบัญชีนี้ไปวางบนเครื่อง CES-BCM (เช่น `C:\MEP\secrets-in\key.json`)
   **ห้าม** ใส่ใน repository, อีเมล หรือแชท และห้ามพิมพ์เนื้อหาไฟล์ออกหน้าจอ
3. จด Spreadsheet ID จาก URL: `https://docs.google.com/spreadsheets/d/<ID>/edit`

### 8.2 เตรียมฝั่งระบบ

สร้างผู้ใช้ role Equipment Pool Staff ที่ employee code `LEGACY-SYNC` ในหน้าผู้ดูแลระบบ
เป็น **service identity ที่ไม่มีคนล็อกอิน**: ตั้งรหัสผ่านสุ่มยาวที่ไม่มีใครรู้ เช่น
`python -c "import secrets; print(secrets.token_urlsafe(32))"` แล้ววางลงช่องรหัสผ่านทันที
**ห้ามจด ห้ามแชร์ ห้ามเก็บ** และห้ามใครล็อกอินด้วยบัญชีนี้ (ระบบใช้บัญชีนี้บันทึกรายการจากชีตทั้งหมดผ่านโปรแกรมเท่านั้น
ไม่สร้างผู้ใช้เองและไม่แปลงชื่อ BME เป็นผู้ใช้ ชื่อ BME อยู่ในหมายเหตุของรายการเท่านั้น)
ต้องมีหอผู้ป่วย (Ward) ชื่อตรงกับชีต และอุปกรณ์ที่มี BCM Code ตรงกันอยู่ในระบบแล้ว
แถวที่หา Ward/BCM ไม่เจอจะถูกข้ามและรายงาน ไม่เดา

**ข้อจำกัดของข้อมูลที่ต้องรู้ (ช่วงเดโม):**
- ทุกรายการรับคืนถูกบันทึกเป็นผลลัพธ์ `usable` เสมอ (Owner ยังไม่กำหนดเกณฑ์ defective); เครื่องมือที่ชีตทำเครื่องหมาย ✗ ที่อุปกรณ์เสริมจะมีแค่ข้อความในหมายเหตุ
- ถ้าแถวรับคืนไม่มีแถวส่งที่ตรงกันในชีต ระบบจะใช้ธุรกรรมที่เปิดอยู่ของอุปกรณ์นั้นในขณะนั้น ซึ่งอาจเป็นรายการที่เจ้าหน้าที่บันทึกในแอปเอง ไม่ใช่จากชีต และจะถูกปิดโดยรายการรับคืนจากชีต

### 8.3 เปิดใช้งาน

```powershell
cd C:\MEP\medical-equipment-pool\deployment\local-staging
.\enable-legacy-sheet-sync.ps1 -KeyFile C:\MEP\secrets-in\key.json -SpreadsheetId <ID>
```

สคริปต์จะคัดลอกคีย์ไปที่ `deployment\local-staging\secrets\legacy-sheet\` (สิทธิ์เฉพาะผู้ใช้/Administrators)
รัน dry-run ก่อน (อ่านอย่างเดียว ไม่บันทึกอะไร) แล้วจึงเปิดบริการ รอบละ 5 นาที
ตัวเลือก: `-StartDate 2026-10-15` (เริ่มย้อนหลังตั้งแต่วันนั้น; ค่าเริ่มต้น = 7 วันล่าสุด
รายการที่เก่ากว่า 7 วันจะไปรอตรวจในหน้า Review ด้วยรหัส OP_TOO_OLD), `-IntervalSeconds`, `-EmployeeCode`

ดูแผนโดยไม่เขียนข้อมูล: `docker compose ... run --rm legacy-sheet-sync python -m app.services.legacy_sheet_sync --once --dry-run`

### 8.4 ตรวจสถานะ

```powershell
.\enable-legacy-sheet-sync.ps1 -Status
```

แสดงว่าเปิดอยู่หรือไม่ สถานะ container และบรรทัดสรุปรอบล่าสุด เช่น
`applied=3 already_applied=40 skipped=2 conflict=1` รายการที่ขัดแย้ง (เช่น ส่งเครื่องที่ถูกส่งไปแล้ว)
จะอยู่ในหน้า Review เดิมของระบบ ให้เจ้าหน้าที่ตัดสินใจ ไม่ถูกแก้อัตโนมัติ รันซ้ำปลอดภัย (ไม่ซ้ำรายการ)

### 8.5 ปิดก่อน Go-Live (บังคับ)

```powershell
.\enable-legacy-sheet-sync.ps1 -Disable
```

หยุดบริการ ตั้งค่า `LEGACY_SHEET_SYNC_ENABLED=false` ลบ `COMPOSE_PROFILES` ออกจาก `.env` และ **ลบไฟล์คีย์ออกจากเครื่อง**
จากนั้น Owner ถอนสิทธิ์แชร์ของ service account ออกจากชีต

**รายการที่ต้องมีใน checklist Go-Live:**
1. ยืนยันว่าปิดซิงก์แล้ว (`-Status` แสดง Enabled = no, Key file present = no) และถอนการแชร์ชีตแล้ว
2. **Owner ตัดสินใจเรื่องฐานข้อมูล:** ธุรกรรม รายการใน ledger และรายการรอตรวจ (review) ที่ซิงก์สร้างไว้
   จะยังอยู่ในฐานข้อมูลถ้าเครื่องเดโมนี้กลายเป็น Production ก่อน Go-Live Owner ต้องตัดสินใจว่าจะรีเซ็ต
   หรือนำเข้าข้อมูลใหม่ (reset/re-import) หรือไม่ และบันทึกการตัดสินใจนั้นไว้

คำสั่ง `update.ps1` หยุดบริการซิงก์ก่อน backup/migration และ build + เริ่มใหม่หลังอัปเดตให้เองเมื่อเปิดใช้งานอยู่
`stop.ps1` หยุดบริการนี้ด้วย

### 8.6 ยังไม่ได้ตรวจบนเครื่องจริง

สคริปต์ PowerShell และการอ่าน Google Sheets จริงยังไม่ได้ทดสอบบนเครื่อง CES-BCM
(ทดสอบอัตโนมัติใช้ข้อมูลสมมุติและ mock เท่านั้น) ให้ Owner ตรวจผลรอบแรกจาก dry-run

## 9. เปิดใช้งานจากนอก รพ. (ช่วง demo) ด้วย Tailscale Funnel

ตามมติ Owner 2026-11-24 (`docs/DECISION_LOG.md`) ช่วง demo ใช้ Tailscale Funnel บนเครื่อง CES-BCM
ให้ได้ URL แบบ `https://<ชื่อเครื่อง>.<tailnet>.ts.net` โดยไม่ต้องมีโดเมน
(ตอน Go-Live จริงใช้ Cloudflare ตาม Roadmap PR25C)

### 9.1 ขั้นตอน

1. เปิด PowerShell 7 ในโฟลเดอร์ `deployment\local-staging` แล้วรัน `.\enable-online.ps1`
2. ถ้ายังไม่มี Tailscale สคริปต์จะถามก่อนติดตั้งด้วย winget (หรือดาวน์โหลดเองที่ https://tailscale.com/download/windows)
3. ถ้ายังไม่ล็อกอิน สคริปต์รัน `tailscale up` และเปิดเบราว์เซอร์ให้ล็อกอิน (ใช้บัญชีที่ Owner กำหนด)
   หน้าต่าง PowerShell จะรอจนล็อกอินในเบราว์เซอร์เสร็จ ไม่ใช่ค้าง
4. ถ้ามีลิงก์ `https://login.tailscale.com/...` แสดงขึ้นมา แปลว่า tailnet ยังไม่เปิด Funnel/HTTPS:
   เปิดลิงก์ กดปุ่ม Enable แล้วรอ สคริปต์จะทำงานต่อเองและตรวจว่า Funnel เปิดแล้ว
   (ถ้าสคริปต์จบด้วยข้อผิดพลาด ให้รัน `.\enable-online.ps1` อีกครั้ง)
5. เมื่อสำเร็จจะแสดง URL สาธารณะ ตรวจสถานะภายหลังด้วย `.\enable-online.ps1 -Status`

สคริปต์ไม่แก้ `.env` และไม่รีสตาร์ตคอนเทนเนอร์: ผู้ใช้เข้าผ่าน nginx ของระบบ (พอร์ตตาม `LOCAL_STAGING_HTTP_PORT`,
ปกติ 80) และเรียก `/api/` ที่ origin เดียวกัน จึงไม่ต้องตั้ง CORS/Host/คุกกี้เพิ่ม (ตรวจจากโค้ดแล้ว:
ไม่มี TrustedHost หรือ CSRF origin check; คุกกี้ refresh เป็น SameSite=Strict ซึ่งใช้ได้กับ origin เดียวกัน)

### 9.2 ความเสี่ยง

- ไม่มีด่านยืนยันตัวตนก่อนถึงหน้าล็อกอินของระบบ ใครมี URL ก็เปิดหน้าล็อกอินได้
- ตามมติ Owner การล็อกอินผิดซ้ำไม่ล็อกบัญชี (`LOGIN_LOCKOUT_ENABLED=false`) จึงเดารหัสผ่านได้ไม่จำกัดครั้ง
  (ระบบยังนับและบันทึก audit) ต้องใช้รหัสผ่านที่คาดเดายาก อย่างน้อย 12 ตัวอักษร โดยเฉพาะบัญชีผู้ดูแล
  และตรวจ audit log เป็นระยะ
- ใช้เฉพาะช่วง demo

### 9.3 ปิดการเข้าถึงจากภายนอก

รัน `.\enable-online.ps1 -Disable` (ใช้ `tailscale funnel --https=443 off` หรือ `tailscale funnel reset`)
การใช้งานใน LAN ไม่กระทบ

### 9.4 หลังรีบูตและหลังอัปเดต

- Funnel ถูกตั้งแบบ `--bg` จึงเก็บใน Tailscale service และคงอยู่ข้าม `start.ps1`/`stop.ps1`/`update.ps1`/`update-online.ps1`
  ไม่ต้องรันสคริปต์ซ้ำ (ระหว่างหยุดระบบ URL จะเปิดไม่ได้จนกว่าจะเริ่มใหม่)
- Tailscale Windows service เริ่มเองตอนเปิดเครื่อง
- Docker Desktop ต้องตั้งให้เริ่มเมื่อ sign in (Settings > General > Start Docker Desktop when you sign in)
  และต้องมีการ sign in เข้า Windows หลังรีบูต ระบบจึงจะกลับมา

### 9.5 ยังไม่ได้ตรวจบนเครื่องจริง

สคริปต์ยังไม่ได้ทดสอบกับ Tailscale/Funnel จริงบนเครื่อง CES-BCM (CI ตรวจเฉพาะ syntax)

## 10. นำเข้าประวัติเก่า (ข้อมูลเดิม)

ไฟล์ Google Sheet เต็มมีหลายชีตและรูปภาพ ระบบจึงรับตรง ๆ ไม่ได้ ให้ตัดเหลือเฉพาะ 4 ชีตและช่วงวันที่ที่ต้องการก่อน

1. ดาวน์โหลด Google Sheet เป็น `.xlsx` เก็บที่ `C:\MEP\history\pool-export.xlsx`
2. เปิด PowerShell 7 ในโฟลเดอร์ `deployment\local-staging` แล้วรัน
   `.\prepare-legacy-history.ps1 -InputFile C:\MEP\history\pool-export.xlsx -Since 2026-05-25`
   (ใส่ `-Until YYYY-MM-DD` ได้ถ้าต้องการจำกัดวันสิ้นสุด) สคริปต์จะแสดงเฉพาะจำนวนแถว ไม่แสดงข้อมูลในเซลล์
3. คอลัมน์ที่ไม่อยู่ในรูปแบบที่ระบบกำหนด (เช่น HN คนไข้) จะถูกตัดทิ้งโดยอัตโนมัติ และสคริปต์จะแสดงเฉพาะชื่อคอลัมน์ที่ถูกตัด ไม่แสดงข้อมูลในเซลล์
4. ได้ไฟล์ `pool-export-import-2026-05-25.xlsx` ในโฟลเดอร์เดียวกัน นำไปอัปโหลดที่เมนู **นำเข้าข้อมูลเดิม**

หมายเหตุ: เป็นการนำเข้าประวัติเท่านั้น **ไม่เปลี่ยนสถานะเครื่องมือปัจจุบัน** และห้ามนำไฟล์จริงเข้า git

## 11. เติมชื่อ BME ย้อนหลังให้แถวที่ซิงก์ไปแล้ว (D22)

แถวที่ซิงก์จาก Google Sheet ก่อนมีฟิลด์ "ชื่อ BME" จะแสดงชื่อผู้ใช้ระบบซิงก์ในฟอร์ม ใช้สคริปต์นี้เติมชื่อจากบันทึกภายในของระบบซิงก์ (ทำครั้งเดียว รันซ้ำได้ปลอดภัย)

1. เปิด PowerShell 7 ในโฟลเดอร์ `deployment\local-staging` แล้วดูตัวอย่างก่อน: `.\backfill-keyer-labels.ps1` (ยังไม่บันทึก แสดงเฉพาะจำนวน)
2. ถ้าจำนวนสมเหตุสมผล บันทึกจริง: `.\backfill-keyer-labels.ps1 -Apply`

เติมเฉพาะช่องที่ยังว่างของแถวที่ระบบซิงก์สร้าง ไม่เขียนทับชื่อเดิม และไม่แสดงชื่อใดบนหน้าจอ (แสดงเฉพาะจำนวน) หมายเหตุ: ถ้าแถวส่งเครื่องถูกปิดด้วยการรับคืนแล้ว ชื่อ BME ฝั่งส่งอาจกู้คืนไม่ได้ จะเติมเฉพาะฝั่งรับ

### ซ่อมป้ายชื่อที่เป็นข้อความระบบ (`-Repair`)

ถ้าในฟอร์มรับเครื่อง คอลัมน์ ผู้รับเครื่อง (BME) แสดงข้อความ "legacy sheet receipt…" แทนชื่อคน ให้ซ่อมหลังอัปเดตระบบเป็นเวอร์ชันที่แก้แล้ว:

1. ดูตัวอย่างก่อน: `.\backfill-keyer-labels.ps1 -Repair` (ยังไม่บันทึก แสดงเฉพาะจำนวน rewritten/cleared)
2. บันทึกจริง: `.\backfill-keyer-labels.ps1 -Repair -Apply`
3. (ไม่บังคับ) เติมชื่อที่ยังว่าง: `.\backfill-keyer-labels.ps1 -Apply`

ตัวซ่อมจะเขียนชื่อ BME กลับจากบันทึกภายในถ้าอ่านได้ ไม่เช่นนั้นล้างเป็นค่าว่าง (ฟอร์มจะพิมพ์ชื่อผู้รับในระบบแทน) ชื่อที่หายไปแล้วกู้คืนไม่ได้ และช่อง ผู้รับเครื่อง (User) ของแถวเก่าที่ว่างอยู่จะไม่ถูกเติมย้อนหลัง

## 12. พอร์ตส่ง HN ให้เครื่องมือคีย์ N Smart (D29, ไม่บังคับ)

ปกติ export API ไม่ส่ง HN เลย จะส่ง HN ได้เฉพาะกรณีทั้งหมดนี้พร้อมกัน: คีย์มีสิทธิ์ `hn` (สร้าง/เพิกถอนได้เฉพาะผู้ดูแลระบบ และมีบันทึกตรวจสอบ) + เรียกผ่านพอร์ตเฉพาะ `EXPORT_HN_PORT` + ที่อยู่ของเครื่องที่ต่อเข้ามา (socket peer) อยู่ใน `EXPORT_HN_ALLOWED_PEERS` พอร์ตปกติของแอปไม่ส่ง HN เด็ดขาด แม้ใช้คีย์ `hn`

1. ใน `.env` ตั้ง `EXPORT_HN_PORT` (เช่น `18443`, ต้องไม่ใช่ 8000 และห้ามซ้ำพอร์ตของ Funnel) และ `EXPORT_HN_ALLOWED_PEERS` (IP หรือ CIDR คั่นด้วยจุลภาค) แล้วรัน `.\update.ps1`/`.\start.ps1` ถ้าตั้งผิด (พอร์ตซ้ำพอร์ตแอป หรือรายการว่าง/ผิดรูปแบบ) ระบบจะปิด HN และบันทึก log ระดับ CRITICAL ว่าปฏิเสธ
2. `compose.yml` เปิดพอร์ตนี้ที่ `127.0.0.1` ของเครื่องโฮสต์เท่านั้น (เครื่องอื่นใน LAN เข้าไม่ได้) เครื่องมือคีย์ต้องรันบนเครื่องโฮสต์เดียวกันและเรียก `http://127.0.0.1:<EXPORT_HN_PORT>/api/v1/export/events`
3. การแสดงที่อยู่ peer: เมื่อเรียกผ่านพอร์ตที่ Docker เปิดให้ ตัวแอปในคอนเทนเนอร์จะเห็นที่อยู่ต้นทางเป็น IP ของ gateway ของ Docker bridge (เช่น `172.18.0.1` หรือ IP ของ WSL/Docker Desktop) ไม่ใช่ `127.0.0.1` ให้หาค่าด้วย `docker network inspect <ชื่อเครือข่าย compose> --format "{{(index .IPAM.Config 0).Gateway}}"` แล้วใส่ใน `EXPORT_HN_ALLOWED_PEERS` (ใส่เป็น CIDR ของเครือข่ายนั้นก็ได้) ถ้าไม่แน่ใจ ให้ทดลองเรียกแล้วดูว่าได้ 403 "Peer not allowed" หรือไม่
4. ระบบไม่เชื่อ header ที่ส่งต่อมา: คำขอที่มี `Tailscale-Funnel-Request`, `X-Forwarded-For` หรือ `Forwarded` ถูกปฏิเสธ (403) บนพอร์ตนี้
5. **ห้ามให้ Tailscale serve/Funnel ชี้มาที่พอร์ต HN** `enable-online.ps1` ตรวจให้ (ไม่ยอมเปิดถ้า `EXPORT_HN_PORT` เท่ากับพอร์ตที่จะเปิด และหลังเปิดจะตรวจ `tailscale serve status`/`funnel status` ถ้าพบพอร์ต HN จะรีเซ็ต Funnel แล้วหยุด) การตรวจนี้อ่านข้อความสถานะของ Tailscale จึงควรตรวจด้วยตา `tailscale serve status` อีกครั้งหลังตั้งค่าใดๆ เกี่ยวกับ Tailscale
6. การเรียกที่ได้ HN แต่ละครั้งบันทึกการตรวจสอบหนึ่งรายการ (คีย์ใด, จำนวนกี่ค่า, เวลา) ไม่เก็บค่า HN และระบบไม่เขียน HN ลง log เครื่องมือภายนอกต้องดูแล HN ที่ได้รับเอง (ที่เก็บและ log)
7. เครื่องมือคีย์รับ HN ผ่านเครื่องเดียวกัน (loopback) จึงใช้ HTTP ได้ ถ้าจะให้เรียกข้ามเครื่อง (tailnet) ต้องใช้ TLS และยังไม่รองรับในชุดนี้

## 13. ทดสอบกู้คืนอัตโนมัติทุกเดือน

ระบบทดสอบว่าไฟล์สำรองล่าสุดกู้คืนได้จริง โดยกู้เข้า**ฐานข้อมูลชั่วคราว**แล้วลบทิ้งทุกครั้ง ไม่แตะฐานข้อมูลที่ใช้งานจริง ไม่ลบไฟล์สำรองหรือ volume ใช้ไฟล์ล่าสุดจาก Google Drive ถ้าตั้งค่า Drive แล้ว ไม่เช่นนั้นใช้ไฟล์สำรองล่าสุดในเครื่อง

- ลงทะเบียน (ทำครั้งเดียว ถามรหัสผ่าน Windows หนึ่งครั้ง เหมือน `schedule-backup.ps1`): `.\schedule-restore-drill.ps1 -Register` งานชื่อ "MEP Monthly Restore Drill" รันวันอาทิตย์แรกของเดือน 03:17 (งานตื่นทุกวันอาทิตย์ แต่สคริปต์ข้ามถ้าไม่ใช่อาทิตย์แรก หรือถ้าเดือนนั้นยังไม่มีผล PASS (ไม่ผ่านหรือพลาด) จะรันซ้ำในอาทิตย์ถัดไป และเริ่มรอบใหม่จะลบฐานข้อมูลชั่วคราวที่ค้างจากรอบก่อนให้) ถ้าชนกับงานสำรองรายชั่วโมง จะรอคิวได้นานสุด 20 นาที
- ดูสถานะ: `.\schedule-restore-drill.ps1 -Status` (งาน รอบล่าสุด และผลทดสอบล่าสุด)
- รันทันที: `.\schedule-restore-drill.ps1 -RunNow` (ใช้เวลาตามขนาดข้อมูล) ยกเลิกงาน: `-Unregister`
- อ่านผล: ไฟล์ `logs\restore-drill\YYYY-MM.json` (ผลเดือนนั้น เขียนทับถ้ารันซ้ำ) มี `result` (PASS/FAIL), `source` (drive/local), `backup_file`, `elapsed_seconds`, `checksum`, `alembic_revision` และ `row_counts` (จำนวนแถวต่อตารางเท่านั้น ไม่มีข้อมูลจริง) และมีอีกหนึ่งบรรทัดใน `logs\install-operations.log` (phase `restore-drill`)
- ถ้า **FAIL** (Task Scheduler จะขึ้นว่าล้มเหลว): (1) เปิดไฟล์ JSON ดูช่อง `error`/`checksum` และ log (2) ถ้าเป็น Docker/Drive/ล็อกไม่ว่าง ให้แก้แล้วรัน `-RunNow` ซ้ำ (`.\drive-backup.ps1 -Status` ตรวจ Drive) (3) ถ้า checksum FAIL หรือกู้คืนไม่ผ่าน ให้ถือว่าไฟล์สำรองนั้นใช้ไม่ได้: รัน `.\backup.ps1` ทันทีเพื่อสร้างไฟล์ใหม่ แล้ว `-RunNow` ตรวจอีกครั้ง (4) ถ้ายัง FAIL แจ้ง Owner ห้ามลบไฟล์สำรองเดิมจนกว่าจะตรวจสาเหตุ
- เพดานการลองซ้ำ: แต่ละเดือนรันอัตโนมัติได้ไม่เกิน 5 ครั้ง ทุกครั้งที่ไม่ผ่านจะถูกบันทึกในรายการ `attempts` ของไฟล์ JSON (พร้อมจำนวน `failures`) และลบฐานข้อมูลชั่วคราวที่ค้างอยู่ทิ้งทุกครั้ง หลังไม่ผ่านครั้งที่ 5 งานอัตโนมัติจะไม่ลองอีกจนถึงเดือนถัดไป (บรรทัด log "Restore drill skipped") และแอปจะแสดงแถบแจ้งเตือน "ระบบทดสอบกู้คืนรายเดือนมีปัญหา: ไม่ผ่านครบ 5 ครั้ง" ให้ผู้ดูแลระบบเห็นในหน้า ตั้งค่า และ แดชบอร์ด (ระบบรายงานผ่านคำสั่ง `python -m app.scripts.record_ops_status` ในคอนเทนเนอร์ backend ถ้ารายงานไม่สำเร็จจะมีคำเตือนใน log แต่ผลทดสอบไม่เปลี่ยน) เมื่อทดสอบผ่านภายหลัง (เช่นสั่ง `-RunNow` ด้วยมือหลังแก้ปัญหา) แถบจะหายเอง แถบเตือนอีกแบบจะขึ้นถ้าไม่มีผลที่ผ่านเกิน 40 วัน (หลังเคยผ่านอย่างน้อยหนึ่งครั้ง)

ยังไม่ได้ตรวจบนเครื่องจริง (Windows/Task Scheduler)

## 14. รันเครื่องมือคีย์ N Smart (NsmartReserve) เป็น container (D38, ไม่บังคับ)

เครื่องมือคีย์ N Smart เป็นโปรแกรมของ Owner **ไม่อยู่ใน repository นี้** ปกติรันเป็นโปรแกรม Windows ข้างๆ ระบบ ถ้าต้องการ จะรันเป็น container แยกอีกตัวในชุด compose เดียวกันได้ (Governance D38 ใน `docs/DECISION_LOG.md`) โดย**ไม่เปลี่ยนเส้นแบ่ง**: backend ของระบบนี้ไม่เรียก N Smart เด็ดขาด container นี้เป็นโปรแกรมแยก คุยกับระบบทาง export API เท่านั้น ใช้คีย์ของตัวเอง และเป็นผู้ดูแลการเชื่อม N Smart ทั้งหมด

- ปิดเป็นค่าเริ่มต้น: อยู่ใน profile `nsmart` ของ `compose.yml` (service ชื่อ `nsmart-keyer`) `start.ps1`/`install.ps1` ไม่สร้างและไม่เริ่มมัน ต้องสั่งเอง ส่วน `stop.ps1` และ `update.ps1`/`update-online.ps1` รู้จักมัน: จะหยุดมันให้ก่อนหยุดระบบ/สำรอง/migrate (ดูข้อ 14.6)
- ต้องใช้ NsmartReserve **3.0.0 ขึ้นไป** (เลิกใช้ Google Sheet แล้ว มีโหมด headless ตั้งค่าผ่าน environment)
- ต่อกับ backend ผ่านเครือข่ายภายใน `nsmart_export` ที่มีเฉพาะ backend กับ container นี้ (เข้า PostgreSQL / Redis / frontend ไม่ได้) ที่อยู่ `http://backend:8000` ไม่เปิดพอร์ตใดๆ ออกเครื่องโฮสต์
- ความลับอยู่ใน `.env` เท่านั้น (ชื่อตัวแปรอยู่ใน `.env.example` ไม่มีค่า) ห้าม commit ห้ามส่งในแชท

### 14.1 เตรียมโฟลเดอร์ของเครื่องมือ (`NSMART_DIR`)

1. วางโฟลเดอร์เครื่องมือ NsmartReserve 3.0.0+ ที่เครื่องโฮสต์ เช่น `C:\MEP\nsmart` ต้องมี `requirements.txt` และโฟลเดอร์ `src\`
2. ก๊อป `deployment\nsmart\Dockerfile.template` ไปไว้ในโฟลเดอร์นั้นเป็นชื่อ `Dockerfile` และก๊อป `deployment\nsmart\dockerignore.template` เป็น `.dockerignore` (กันไฟล์ config/ข้อมูล/คีย์หลุดเข้า build; image ไม่มีความลับฝังอยู่)

```powershell
Copy-Item <repo>\deployment\nsmart\Dockerfile.template   C:\MEP\nsmart\Dockerfile
Copy-Item <repo>\deployment\nsmart\dockerignore.template C:\MEP\nsmart\.dockerignore
```

### 14.2 เตรียมโฟลเดอร์ config (`NSMART_CONFIG_DIR`)

โฟลเดอร์ที่ใส่ไฟล์ตั้งค่าของเครื่องมือ (เมานต์แบบอ่านอย่างเดียว) เช่น `C:\MEP\nsmart\config` ต้องมี `departments.json` (บัญชีแผนก มีรหัสผ่าน ปกป้องสิทธิ์ไฟล์), `ward_map.json`, `equipment.json`, `data_1.xlsx` (รายการเครื่อง Pool) และ `realtime.json` (ไม่บังคับ ห้ามใส่คีย์/รหัสผ่านในไฟล์นี้) ไม่ต้องใส่ `mep_url` (compose กำหนดให้)

### 14.3 สร้างคีย์ export ของเครื่องมือเอง

ผู้ดูแลระบบเข้าแอป > ตั้งค่า > คีย์ export สร้างคีย์ใหม่ **สำหรับ container นี้โดยเฉพาะ** ติ๊กสิทธิ์ `keying_report` (ให้แจ้งสถานะคีย์กลับ) **ห้ามติ๊ก `hn`** คัดลอกค่า (`mepx_...`) เก็บไว้ใช้ในข้อ 14.4 ค่าแสดงครั้งเดียว ถ้าหายให้สร้างใหม่และเพิกถอนอันเดิม

### 14.4 ตั้งค่า `.env` (ที่ `deployment\local-staging\.env`)

เพิ่มบรรทัด (ชื่อตัวแปรเท่านั้นที่อยู่ใน `.env.example` ส่วนค่าจริงใส่เองในเครื่อง):

```
NSMART_DIR=C:\MEP\nsmart
NSMART_CONFIG_DIR=C:\MEP\nsmart\config
NSMART_MEP_EXPORT_KEY=<คีย์ mepx_ จากข้อ 14.3>
NSMART_BME_USERNAME=<บัญชี BME>
NSMART_BME_PASSWORD=<รหัสผ่าน BME>
NSMART_MODE=shadow
```

เริ่มที่ `NSMART_MODE=shadow` เสมอ (วางแผนอย่างเดียว ไม่คีย์อะไรใน N Smart) ตัวแปรอื่น: `NSMART_START_FROM`, `NSMART_LIVE_START_FROM`, `NSMART_ASSUME_KEYED_BEFORE`, `NSMART_LIVE_RETURNS`, `NSMART_LIVE_ISSUE_EQUIPMENT`, `NSMART_CHECK` (ดูรายละเอียดใน README ของเครื่องมือ)

### 14.5 เริ่ม ตรวจ และเปลี่ยนเป็นโหมดคีย์จริง

คำสั่งทั้งหมดรันที่ `deployment\local-staging` (ใช้ชื่อโปรเจกต์เดียวกับสคริปต์) และต้องมี `--profile nsmart` ทุกครั้ง:

```powershell
$dc = @('compose','-p','mep-local-staging','--env-file','.env','--profile','nsmart')
docker @dc config --services                      # ต้องเห็น nsmart-keyer
docker @dc up -d --build nsmart-keyer             # สร้าง image + เริ่ม
docker @dc ps nsmart-keyer                        # สถานะ (ควรเป็น healthy ภายใน ~2 นาที)
docker @dc logs --tail 50 nsmart-keyer            # ต้องเห็น "NsmartReserve v3.0.0 ... (headless)"
docker @dc exec nsmart-keyer python src/nsmart_realtime.py check
docker @dc exec nsmart-keyer python src/nsmart_realtime.py status
```

ถ้าเคยรันเครื่องมือเป็นโปรแกรม Windows มาก่อน:
1. **ปิดตัว Windows ให้หมดก่อน** (`uninstall-task.cmd` หรือปิดหน้าต่าง แล้วตรวจว่าไม่มีโปรเซสค้าง) **ห้ามรันสองตัวพร้อมกันกับ N Smart บัญชีเดียวกัน** จะคีย์ซ้ำทุกรายการ
2. ถ้าต้องการให้ container จำว่าเคยคีย์อะไรไปแล้ว ก๊อปไฟล์คิวเดิมเข้า volume `nsmart_data` (ทำหลังข้อ 1 ก่อนเปลี่ยนเป็น live; ไฟล์ `realtime_live.db` ของโหมด live):

```powershell
docker @dc run --rm --no-deps -v "C:\MEP\nsmart\data:/import:ro" --entrypoint sh nsmart-keyer -c "cp /import/realtime_live.db* /app/data/"
```

3. ช่วงที่เจ้าหน้าที่คีย์ N Smart ด้วยมือ ใส่ `NSMART_ASSUME_KEYED_BEFORE` เป็นเวลาที่เริ่มให้เครื่องมือคีย์ต่อ (เวลาไทย เช่น `2026-12-07 08:00`) รายการก่อนเวลานั้นจะไม่ถูกคีย์ซ้ำ และเครื่องมือแจ้งระบบว่า "คีย์แล้ว" ให้ ก่อนคีย์ใบยืมทุกครั้งเครื่องมือยังตรวจรายการ "ยังไม่คืน" ใน N Smart (`reserve_hn.php`) เครื่องที่ถูกยืมให้แผนกเดียวกันแล้วจะข้าม ถ้าอ่านหน้านั้นไม่ได้จะรอลองใหม่ ไม่คีย์โดยไม่ตรวจ

เปลี่ยนเป็นโหมดคีย์จริง (Owner เป็นผู้ตัดสินใจ): ดู log โหมด shadow ว่าแผนถูกต้องก่อน แล้วแก้ `.env` เป็น `NSMART_MODE=live`, ตั้ง `NSMART_LIVE_START_FROM` และ `NSMART_ASSUME_KEYED_BEFORE` เปิดทีละส่วน (`NSMART_LIVE_RETURNS=true` และ/หรือ `NSMART_LIVE_ISSUE_EQUIPMENT=INFUSION PUMPS`) แล้วสั่ง `docker @dc up -d nsmart-keyer` อีกครั้ง (สร้าง container ใหม่ด้วยค่าใหม่) เปิดทีละชนิดและตรวจ N Smart ด้วยตาทุกครั้ง

### 14.6 หยุด อัปเดต ถอด

```powershell
docker @dc stop nsmart-keyer            # หยุด (restart: unless-stopped จะไม่เริ่มเองหลังรีบูต Docker จนกว่าจะสั่ง up)
docker @dc rm -sf nsmart-keyer          # ถอด container (volume nsmart_data ยังอยู่)
docker @dc up -d --build nsmart-keyer   # อัปเดตเมื่อวาง src ของเครื่องมือเวอร์ชันใหม่ใน NSMART_DIR
```

- `stop.ps1` หยุด `nsmart-keyer` ให้เอง (ใช้ `--profile nsmart`) `update.ps1`/`update-online.ps1` หยุดมันก่อนสำรองและ migrate ถ้ามันรันอยู่ แล้วเริ่มให้ใหม่หลังอัปเดตสำเร็จ (ไม่เริ่มให้ถ้าก่อนหน้านั้นไม่ได้รันอยู่) ไม่ต้องหยุดเองก่อนอีกแล้ว ส่วนการกู้คืน (`restore.ps1`) และ `docker compose down` ยังไม่จัดการให้: ให้ `stop` แล้ว `rm -sf nsmart-keyer` เองก่อน เพราะเครือข่าย `nsmart_export` ที่มันใช้อยู่จะถอดไม่ได้ขณะมันยังรัน
- ถ้าอัปเดตล้มเหลวกลางทาง `nsmart-keyer` จะยังหยุดอยู่ (สคริปต์เริ่มให้ใหม่เฉพาะเมื่ออัปเดตสำเร็จ) ให้แก้ปัญหาแล้วรันอัปเดตซ้ำ หรือเริ่มเองด้วย `docker @dc up -d nsmart-keyer`
- ถ้าสำรอง volume `nsmart_data` ล้มเหลว สคริปต์แค่เตือนสีเหลืองและบันทึก log: การสำรองฐานข้อมูล การอัปโหลด Drive และการอัปเดตไม่ถูกขัดขวาง
- **อย่าลบ volume `nsmart_data`** (เช่น `docker compose down -v`): เครื่องมือจะลืมว่าเคยคีย์อะไรไปแล้ว ถ้าจำเป็นต้องลบ ให้ตั้ง `NSMART_ASSUME_KEYED_BEFORE` เป็นเวลาปัจจุบันก่อนเริ่มใหม่ (เครื่องมือไม่ยอมเริ่มถ้าคิวว่างแต่เวลาเริ่มเก่า) `backup.ps1` และการสำรองก่อนอัปเดตจะเก็บ volume นี้ให้เองเมื่อมีอยู่ เป็นไฟล์ `backups\mep-nsmart-<env>-<เวลา UTC>.tar.gz` พร้อม `.manifest.json` (SHA-256) ไฟล์นี้ไม่ถูกลบอัตโนมัติและยังไม่ถูกอัปโหลดขึ้น Drive ให้คัดลอกไปเก็บพร้อมการสำรองอื่นของ Owner
- ปิดใช้งานถาวร: ลบตัวแปร `NSMART_*` ออกจาก `.env` และ `rm -sf` ตามข้างบน ระบบหลักไม่ได้รับผลกระทบ

### 14.7 แก้ปัญหาเบื้องต้น

| อาการ | ตรวจและแก้ |
|---|---|
| container รีสตาร์ทวน / `Exited (2)` | `logs nsmart-keyer` ดูข้อความ: ไม่มีคีย์ (`NSMART_MEP_EXPORT_KEY`), ไม่มีบัญชี BME, ไม่พบ `departments.json` ใน `NSMART_CONFIG_DIR` |
| log ขึ้น "ต่อระบบ Equipment Pool ยังไม่ได้" ซ้ำ | backend ยังไม่พร้อมหรือคีย์ถูกเพิกถอน (401) สร้างคีย์ใหม่ตามข้อ 14.3 แล้วแก้ `.env` + `up -d nsmart-keyer` |
| `unhealthy` | `exec nsmart-keyer python src/nsmart_realtime.py health` ดูรายการที่ต้องดู (เช่น ไม่ได้อ่านระบบนานเกิน, งานรอลองใหม่ค้าง) |
| build ไม่ผ่าน "not found" | `NSMART_DIR` ไม่ถูกต้อง หรือโฟลเดอร์ไม่มี `Dockerfile` / `requirements.txt` / `src\` (ข้อ 14.1) |
| ไม่คีย์อะไรเลย | ยังเป็น `NSMART_MODE=shadow` (ค่าเริ่มต้น) หรือ `NSMART_LIVE_RETURNS` / `NSMART_LIVE_ISSUE_EQUIPMENT` ยังไม่เปิด |

ยังไม่ได้ตรวจบนเครื่องจริง: ตรวจแล้วเฉพาะ `docker compose config` (ทั้งแบบมีและไม่มี profile) และการทดสอบเครื่องมือด้วยตัวจำลอง ยังไม่เคย build/รัน container นี้บน Docker Desktop จริง ให้ตรวจผลแต่ละขั้นด้วยตา
