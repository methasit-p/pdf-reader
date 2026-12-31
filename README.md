# อ่าน

แอปอ่าน PDF แบบเรียบง่ายบนเว็บ ใช้หน้าตาเดียวกับซองเงิน เปิดไฟล์จากเครื่องหรือ Google Drive แล้วกลับมาอ่านต่อหน้าเดิมได้

- อ่าน: เลื่อนต่อเนื่อง ซูมด้วยสองนิ้วหรือแตะสองครั้ง ไปหน้าที่ต้องการ ค้นหาคำ (รวมสระอำที่ PDF เขียนไม่เหมือนกัน) โหมดกลางคืน
- ไฟล์ที่เคยเปิดเก็บไว้ในเครื่อง อ่านได้โดยไม่ต้องต่ออินเทอร์เน็ต
- Drive: ขอสิทธิ์อ่านอย่างเดียว ไฟล์ส่งตรงจาก Google มาที่เครื่อง ไม่ผ่านเซิร์ฟเวอร์อื่น
- ไม่มี: แก้ไข PDF เซ็นชื่อ แปลงไฟล์ OCR

## เปิดใช้เว็บ

1. ที่ Settings > Pages ของ repository นี้ เลือก Source เป็น **GitHub Actions** (GitHub แบบฟรีใช้ Pages ได้เฉพาะ repository สาธารณะ)
2. ที่แท็บ Actions เลือก App แล้วกด Run workflow เว็บจะอยู่ที่ `https://methasit-p.github.io/pdf-reader/`
3. เปิดเว็บบนมือถือ แล้วเลือก "เพิ่มลงในหน้าจอหลัก" ในเมนูของเบราว์เซอร์

## เชื่อม Google Drive

ทำใน [Google Cloud Console](https://console.cloud.google.com/) ครั้งเดียว

1. สร้างโปรเจกต์ แล้วเปิดใช้ **Google Drive API**
2. ตั้งค่าหน้าขอความยินยอม (Google Auth Platform) เลือกผู้ใช้แบบ External ปล่อยสถานะเป็น Testing แล้วเพิ่มอีเมลของตัวเองเป็น Test user
3. สร้าง OAuth Client ID ชนิด **Web application** ใส่ Authorized JavaScript origins เป็น `https://methasit-p.github.io` (และ `http://localhost:5173` ถ้าจะลองบนคอมพิวเตอร์)
4. ใส่ Client ID ลงใน `src/config.json` แล้ว commit

Client ID ไม่ใช่ความลับ เปิดเผยได้ แต่**ห้ามใส่ Client secret** ในโค้ด แอปนี้ไม่ต้องใช้

ตอนล็อกอิน Google จะเตือนว่ายังไม่ได้ตรวจสอบแอป เพราะแอปอยู่ในสถานะ Testing และสิทธิ์แต่ละครั้งอยู่ได้ราวหนึ่งชั่วโมง หลังจากนั้นต้องกดเชื่อมใหม่

## สำหรับแก้โค้ด

```
npm ci
npm run dev
npm test
VITE_GOOGLE_CLIENT_ID=test npm run build && CHROME=<path to chrome> npm run e2e
```

- `src/viewer.ts` วาดหน้า ซูม และทำเครื่องหมายคำที่ค้นเจอ (PDF.js แบบ legacy สำหรับเบราว์เซอร์รุ่นเก่า)
- `src/drive.ts` ล็อกอินและอ่าน Drive
- `src/library.ts` ไฟล์และหน้าที่ค้างไว้ ใน IndexedDB
- `src/search.ts` เทียบคำภาษาไทย
