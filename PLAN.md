# Plan: Web quản lý phân công giảng dạy và bán trú (THCS)

Trạng thái: ĐÃ DUYỆT (25/12/2026)

## Tiến độ (cập nhật 25/12/2026)
Đã xong, đã review và commit: T1, T2, T3, T4, T5, T7, T8, T9, T10, T14, T15, T16, T6. Còn lại: T11, T12, T17 (song song), rồi T13. Chủ dự án đã yêu cầu làm hết phần còn lại và chụp giao diện mọi trang.

**Chủ dự án đã quyết (25/12/2026):** thêm ngày bắt đầu/kết thúc cho phân công và thêm danh mục ngày nghỉ của trường. Chi tiết ở T14, T15, T16, T6. Phần chi tiết này đã duyệt 25/12/2026.

**Ghi chú cho task sau:**
- T11, T12: phân công, khối lượng GV, độ phủ chương trình lấy từ `getAssignmentBoard(semester, date)` ở `@/features/assignments/queries`.
- T11: dùng `getMealReport`, `getMonthlySummary` và `tally`, `getSubstitutionBoard`, `getTimetable` + `buildGrid`, `getPayReport`; không tính lại.
- T12: "tiết chưa có người dạy thay" là `status !== "covered"`; `listMySubstitutions` cho trang GV; lịch GV cần query riêng với `requireStaff` và `activeVersion`.
- T13: README phải dặn proxy ngược ghi đè `X-Forwarded-For`, đặt `NODE_ENV`, `DATABASE_PATH`, `BETTER_AUTH_URL`, không chạy `db:seed` trên máy chủ; thử nhập một file Excel thật của trường.

## Mục tiêu chung
Trang web online cho một trường THCS. Ban giám hiệu (BGH, vai trò `admin`) quản lý phân công, thời khóa biểu, dạy thay, trực bán trú, học sinh bán trú. Giáo viên (vai trò `teacher`) đăng nhập xem lịch của mình.

### Trong phạm vi
1. Danh mục: năm học, học kỳ, tổ, môn, chương trình (tiết/tuần), lớp, khung giờ tiết, nhân sự (GV và bảo mẫu), kiêm nhiệm.
2. Phân công GV - môn - lớp; tổng tiết, thừa/thiếu so với định mức.
3. Thời khóa biểu (TKB) xếp tay, chặn trùng GV và trùng lớp, có bản nháp và bản công bố.
4. Nghỉ phép, dạy thay, gợi ý người dạy thay.
5. Trực bán trú (ăn, ngủ), tổng hợp công và tiền bồi dưỡng theo tháng.
6. Học sinh bán trú, điểm danh, báo suất ăn. Nhập danh sách học sinh từ Excel.
7. Xuất Excel và bản in.

### Ngoài phạm vi
Thu tiền ăn, xếp TKB tự động, tài khoản phụ huynh, gửi tin nhắn/email, nhiều trường trên một hệ thống, GV tự gửi đơn nghỉ (BGH ghi nhận).

## Quyết định nghiệp vụ
- **Định mức THCS mặc định 20 tiết/tuần** (Thông tư 99/2026/TT-BGDĐT, hiệu lực 30/11/2026, thay Thông tư 05/2025 với mức 19). Lưu theo từng học kỳ, BGH sửa được. Có thể ghi đè theo từng người (hiệu trưởng 2, phó hiệu trưởng 4).
- **Được dạy vượt định mức.** Định mức chỉ là mốc để tính thừa/thiếu, không phải giới hạn. Phân công quá 20 tiết/tuần vẫn lưu bình thường, không chặn, không hỏi lại; hệ thống ghi rõ số tiết vượt mỗi tuần và cả học kỳ để tính dạy thêm giờ.
- **Giảm tiết kiêm nhiệm mặc định**: chủ nhiệm 4, tổ trưởng 3, tổ phó 1, phụ trách phòng bộ môn 3, phụ trách thiết bị 3. BGH sửa được. Quá 2 nhiệm vụ thì cảnh báo, không chặn. Các số này lấy từ báo chí, trường cần đối chiếu văn bản gốc.
- **Một môn của một lớp có thể nhiều GV dạy** (KHTN tách Lý/Hóa/Sinh; Lịch sử và Địa lí; Nghệ thuật). Tổng tiết của các GV phải khớp chương trình, lệch thì cảnh báo.
- **Phân công theo học kỳ**, vì Công nghệ 8, 9 có 52 tiết/năm (HK1 1 tiết/tuần x 18 tuần, HK2 2 tiết/tuần x 17 tuần).
- **Đổi GV giữa học kỳ**: phân công có `from_date`, `to_date`; để trống là từ đầu, đến hết học kỳ. Phân công cũ đóng vào hôm trước, phân công mới mở từ ngày đổi. Kiêm nhiệm và định mức riêng vẫn tính cả học kỳ.
- **Số tiết theo ngày và theo học kỳ**: tổng tiết/tuần, thừa/thiếu, đủ chương trình tính tại một ngày (mặc định hôm nay, nằm ngoài học kỳ thì lấy ngày đầu hoặc cuối). Tổng cả học kỳ = tiết/tuần x số tuần của học kỳ x (số ngày dạy trong thời gian phân công / số ngày dạy của học kỳ); ngày dạy là thứ Hai đến thứ Bảy, trừ ngày nghỉ. Phân công trọn học kỳ luôn đúng bằng số tuần đã khai (18, 17).
- **TKB đã công bố là lịch thật**: đổi phân công không tự làm mất tiết trong bản đã công bố. Muốn đổi thì công bố bản mới từ ngày đổi; trước lúc đó hệ thống chỉ cảnh báo.
- **Ngày nghỉ của trường** tính cả ngày, theo khoảng ngày. Ngày nghỉ không có tiết dạy, không cần dạy thay, không xếp hay xác nhận trực, không điểm danh, suất ăn bằng 0. Thêm ngày nghỉ KHÔNG xóa dữ liệu đã có, chỉ không tính; bỏ ngày nghỉ thì tính lại. Không làm: nghỉ nửa ngày, dạy bù hoặc hoán đổi ngày.
- **Chương trình mặc định (tiết/tuần)**: Ngữ văn 4, Toán 4, Ngoại ngữ 1 3, GDCD 1, Lịch sử và Địa lí 3, KHTN 4, Công nghệ 1 (khối 8, 9 ở HK2 là 2), Tin học 1, GDTC 2, Nghệ thuật 2, HĐTN-HN 3, GDĐP 1.
- **Trực bán trú tính tiền, không quy đổi ra tiết.** Đơn giá theo loại ca, chép vào từng lượt trực khi xác nhận để đổi giá về sau không làm sai tháng cũ.
- **Suất ăn** = học sinh đăng ký ăn vào thứ đó, trừ học sinh đã báo vắng.
- **Quyền của GV**: xem TKB đã công bố, lịch trực và công trực của mình. Điểm danh bán trú khi có ca trực hôm đó (học sinh ở phòng mình trực) hoặc là chủ nhiệm (học sinh lớp mình). Không xem được học sinh khác.

## Ràng buộc kỹ thuật (áp dụng cho mọi task)
- Next.js 16 (App Router, `src/`), React 19, TypeScript strict, Tailwind 4, shadcn/ui, Zod 4, ExcelJS, Vitest, Playwright. Ghim đúng phiên bản, commit lockfile. Nếu Next.js chưa hỗ trợ TypeScript 7 thì dùng bản 5.x/6.x mà Next.js hỗ trợ.
- Next.js 16 dùng `proxy.ts` thay cho `middleware.ts`. Đọc tài liệu trong `node_modules/next/dist/docs` hoặc trang chính thức trước khi dùng API không chắc.
- **SQLite** qua `better-sqlite3` + Drizzle ORM (`drizzle-orm` đúng khoảng peer của `better-auth`, hiện là `^0.45.2`), migration bằng `drizzle-kit`. Đường dẫn file lấy từ `DATABASE_PATH`, mặc định `data/dev.db`. Mỗi kết nối bật `foreign_keys=ON`, `journal_mode=WAL`, `busy_timeout=5000`. Thao tác kiểm tra rồi ghi (xếp tiết, dạy thay, trực) nằm trong một transaction `immediate`.
- **Đăng nhập**: Better Auth (email + mật khẩu, plugin `admin`), tắt tự đăng ký, chỉ BGH tạo tài khoản. Vai trò `admin`/`teacher`.
- Không dùng Supabase, Docker hay dịch vụ đám mây nào.
- **CodeGraph**: dự án có chỉ mục `.codegraph/` (chỉ ở máy, không vào git, không được xóa). Trước khi tìm hoặc đọc code, chạy `codegraph explore "<tên hàm hoặc câu hỏi>"`; sửa xong task thì chạy `codegraph sync`.
- Phân lớp:
  - `src/domain/`: hàm thuần, không import Next, React, Drizzle, `@/db`, `@/server`, không gọi `new Date()` không tham số.
  - `src/db/`: kết nối, schema. `src/server/`: Better Auth, kiểm tra quyền. Chỉ `src/server/`, `queries.ts`, `actions.ts` và script được import `@/db`.
  - `src/features/<tên>/`: `queries.ts` (đọc), `actions.ts` (Server Action: kiểm tra quyền, validate Zod, gọi domain, ghi DB), `components/`.
  - `src/app/`: trang mỏng, chỉ ghép feature.
- Bảo mật: SQLite không tự phân quyền, nên MỌI hàm export trong `queries.ts`, `actions.ts` và mọi route phải gọi `requireAdmin()` hoặc `requireStaff()` ở dòng đầu; kiểm tra ở `proxy.ts` hay layout không tính là đủ. Truy vấn cho GV luôn lọc theo `staff_id` lấy từ phiên, không nhận từ client. `src/db/client.ts` và `src/server/**` có `import 'server-only'` (Vitest alias sang file rỗng, script `tsx` chạy với `--conditions=react-server`).
- `data/`, `*.db*`, `.env*` (trừ `.env.example`) nằm trong `.gitignore`. `db:reset` chỉ chạy với `data/dev.db` hoặc `data/e2e-*.db`, file khác thì báo lỗi và dừng.
- Ngày lưu dạng chữ `YYYY-MM-DD`, múi giờ hiển thị Asia/Ho_Chi_Minh. Tuần bắt đầu thứ Hai. Tiền VND là số nguyên.
- Giao diện, thông báo lỗi, comment: tiếng Việt đủ dấu. Tên bảng, cột, biến: tiếng Anh. URL: tiếng Việt không dấu.
- Giao diện dùng được trên điện thoại (375px) với các trang của GV.
- Khi nhiều worker chạy song song: không chạy `next build`, không sửa `package.json`, không `db:reset` file `data/dev.db`. Phiên chính chạy build cuối mỗi đợt. Các lệnh kiểm tra độc lập (unit, typecheck, lint) thì chạy đồng thời.
- E2E tách biệt theo `PORT`: cấu hình Playwright tự dùng `data/e2e-<PORT>.db` (tạo mới, migrate, seed trước khi chạy) và `distDir` riêng `.next-<PORT>`, để nhiều spec chạy song song mà không đụng nhau.

## Mô hình dữ liệu (hợp đồng chung)
| Nhóm | Bảng và cột chính |
|---|---|
| Tài khoản | Bảng của Better Auth: `user`(thêm role `admin`/`teacher`, banned, staff_id; client không tự đặt được), `session`, `account`, `verification` |
| Năm học | `school_years`(name, start_date, end_date); `semesters`(school_year_id, number 1/2, start_date, end_date, weeks, standard_periods mặc định 20, is_current); `school_holidays`(school_year_id, name, from_date, to_date), xóa theo năm học |
| Danh mục | `departments`; `subjects`(code, name, short_name, color); `curriculum`(school_year_id, grade 6-9, subject_id, semester_number, periods_per_week kiểu real, bội số 0,5); `classes`(school_year_id, grade, name, room); `period_times`(session `S`/`C`, period, start_time, end_time) |
| Nhân sự | `staff`(code, full_name, kind `teacher`/`boarding`, department_id, email, phone, active); `staff_subjects`; `staff_quota_overrides`(staff_id, semester_id, standard_periods); `duty_types`(name, reduction, is_homeroom); `staff_duties`(staff_id, duty_type_id, semester_id, class_id bắt buộc nếu là chủ nhiệm) |
| Phân công | `teaching_assignments`(semester_id, class_id, subject_id, staff_id, periods_per_week, from_date null, to_date null), duy nhất theo 4 khóa và `coalesce(from_date, '')`; hai dòng cùng 4 khóa không được chồng ngày |
| TKB | `timetable_versions`(semester_id, name, effective_from, status `draft`/`published`); `timetable_slots`(version_id, weekday 2-7, session, period, assignment_id, class_id, staff_id), duy nhất (version, weekday, session, period, class_id) và (version, weekday, session, period, staff_id); FK kép tới phân công để class_id/staff_id không lệch |
| Dạy thay | `leaves`(staff_id, from_date, to_date, session null = cả ngày, reason); `substitutions`(date, slot_id, session, period, absent_staff_id, substitute_staff_id, note), duy nhất (date, slot_id) và (date, session, period, substitute_staff_id) |
| Trực bán trú | `boarding_locations`(name, kind `an`/`ngu`, capacity); `boarding_shifts`(name, kind, start_time, end_time, rate_vnd); `boarding_duties`(date, shift_id, location_id, staff_id, status `planned`/`done`/`absent`, rate_vnd_snapshot), duy nhất (date, shift_id, staff_id) |
| Học sinh | `students`(code, full_name, birth_date, gender, class_id, parent_phone, active); `boarding_enrollments`(student_id, from_date, to_date, weekdays dạng JSON, meal_location_id, sleep_location_id, diet_note); `boarding_attendance`(student_id, date, status `present`/`excused`/`unexcused`, marked_by), duy nhất (student_id, date) |

Quy ước giá trị: khóa chính là số nguyên tự tăng (riêng bảng Better Auth dùng chuỗi); thuộc tính Drizzle viết camelCase, cột viết snake_case; `weekday` 2-7 là thứ Hai đến thứ Bảy, 8 là Chủ nhật; `session` `S` sáng, `C` chiều; `period` đếm từ 1 trong mỗi buổi; giờ dạng `HH:MM`; tháng dạng `YYYY-MM`.

Ràng buộc duy nhất, khóa ngoại và CHECK (vai trò, trạng thái, khối, thứ, định dạng ngày) đặt ngay trong schema SQLite.

Bản TKB áp dụng cho ngày `d` là bản `published` có `effective_from` lớn nhất mà không vượt quá `d`, trong học kỳ chứa `d`.

## Hợp đồng xuất Excel
Trang đặt `<ExportButton href="...">` (tạo ở T1). Route do T11 viết:
- `/api/export/phan-cong?semesterId=`
- `/api/export/tong-hop-tiet?semesterId=`
- `/api/export/thoi-khoa-bieu?versionId=&view=lop|gv`
- `/api/export/day-thay?from=&to=`
- `/api/export/cong-truc?month=YYYY-MM`
- `/api/export/suat-an?date=YYYY-MM-DD`

## Sổ tay cho worker (từ T5 trở đi)
**Hàm có sẵn, dùng lại, không viết bản khác:**
- `@/lib/page-guard`: `requireAdminPage()`, `requireStaffPage()` ở dòng đầu mỗi page.
- `@/server/authz`: `requireAdmin()`, `requireStaff()` ở dòng đầu mỗi hàm export trong `queries.ts`, `actions.ts`; `canMarkAttendance`, `visibleStudentIds`, `assertCanDeactivateStaff`.
- `@/lib/action`: mọi Server Action viết `return runAction(async () => { await requireAdmin(); ... }, { unique, foreignKey })`, ném `ActionError(message, fieldErrors?)` cho lỗi nghiệp vụ. `@/lib/usage`: `write(db, run)` (transaction immediate rồi revalidate), `confirmation(message)` (máy chủ hỏi lại, `ActionForm` tự gửi lại kèm `confirmed: true`), `describeUsage`, `assertUnused`.
- `@/lib/semester`: `getSelectedSemester()` (chỉ trang BGH; `null` thì hướng dẫn vào `/danh-muc`). `@/lib/today`: `today()`.
- `@/db/client`: `getDb()`, kiểu `DbExecutor`. Kiểm tra rồi ghi thì gói trong `getDb().transaction((tx) => {...}, { behavior: "immediate" })`, callback đồng bộ. `@/db/errors`: `isUniqueViolation`, `isForeignKeyViolation`, `triggerViolation`.
- `@/domain`: toàn bộ phép tính và kiểm tra xung đột. Không viết lại trong feature; thiếu thì báo.
- `@/components`: `PageHeader`, `DataTable` (cột khai báo trong Client Component), `ConfirmDialog` (`onConfirm` trả `false` để giữ mở), `ExportButton`; `form-kit` (`FormDialog`, `ActionForm`, `SelectField`, `CheckboxField`, `DeleteDialog`, `RowActions`, `ReturnFocus`, `runWithToast`), `TextField`, `useHydrated`, `useReturnFocus` (trả tiêu điểm khi đóng hộp thoại mở bằng state), `PrintButton`; form dùng `field` + `react-hook-form`. Component mới chỉ dùng cho feature thì đặt trong `components/` của feature đó.
- `e2e/helpers/auth`: `loginAs(page, "admin" | "homeroomTeacher" | "dutyTeacher")`. `e2e/helpers/data`: mỗi file spec gọi `test.beforeAll(resetData)` để bắt đầu từ dữ liệu mẫu sạch. E2E mặc định hôm nay là 2027-01-13 (thứ Tư); dữ liệu mẫu ở `@/db/seed-data`.

**Cách làm:**
- Thông tin nhạy cảm (học sinh, điện thoại) chỉ chọn đúng cột cần gửi xuống trình duyệt.
- Server Action kiểm tra lại mọi quy tắc ở máy chủ, không tin dữ liệu giao diện gửi lên. Sửa xong gọi `revalidatePath`.
- Mẫu tham khảo: `src/features/auth/`, `src/app/(admin)/tai-khoan/`, `e2e/auth.spec.ts`.
- Mỗi task: viết spec e2e, tự xem ảnh chụp trang ở 1280px (trang GV thêm 375px), chạy đồng thời `npm run lint`, `npm run typecheck`, `npx vitest run <phạm vi của task>`. Lỗi typecheck ở feature của worker khác thì bỏ qua và ghi lại. Không commit, không sửa ngoài phạm vi, chỉ tắt tiến trình mình mở.
- Log và script tạm đặt tên theo mã task (scratchpad dùng chung). Dữ liệu có thể đã bị người khác sửa sau lúc mở trang: gửi kèm trạng thái đang thấy, lệch thì từ chối và tải lại, không ghi đè âm thầm.
- Báo cáo ngắn: file, export dùng chung, kết quả thật của lệnh, chỗ lệch với plan, điểm chưa chắc chắn.

---

## Task T1: Khung dự án
- Mục tiêu: `git init`; tạo ứng dụng Next.js; cài sẵn TOÀN BỘ thư viện; cấu hình Tailwind, shadcn (button, input, select, dialog, table, tabs, badge, sonner, form, popover, calendar, sheet), Vitest, Playwright, ESLint; Drizzle, Better Auth, better-sqlite3 (chưa viết schema); `.env.example`, `.gitignore`; component dùng chung `ExportButton`, `PageHeader`, `ConfirmDialog`, `DataTable`; CSS in A4 ngang. Script: `dev`, `build`, `lint`, `typecheck`, `test`, `test:db`, `test:e2e`, `db:generate`, `db:migrate`, `db:seed`, `db:reset`, `db:backup`.
- File được phép sửa: toàn bộ thư mục, trừ `PLAN.md`.
- Tiêu chí hoàn thành: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` -> đều thoát mã 0; một test mở SQLite `:memory:` bằng better-sqlite3 -> đạt.
- Phụ thuộc: không.

## Task T2: Cơ sở dữ liệu, kiểm tra quyền, dữ liệu mẫu
- Mục tiêu: schema Drizzle và migration cho toàn bộ bảng ở "Mô hình dữ liệu", index cho khóa ngoại; cấu hình Better Auth ở `src/server/auth.ts`; `src/server/authz.ts` gồm `requireAdmin()`, `requireStaff()`, `canMarkAttendance(staffId, studentId, date)`, `visibleStudentIds(staffId, date)`. `scripts/seed.ts`: năm học 2026-2027, 2 học kỳ, 8 lớp (6A-9B), 12 môn, chương trình mặc định, khoảng 20 GV, 4 bảo mẫu, 80 học sinh (tên giả), phân công đủ cho HK2, 1 TKB công bố, 1 tuần trực; tài khoản thử 1 admin và 2 GV (chỉ tạo khi không phải production). `scripts/backup.ts`: sao lưu an toàn khi web đang chạy (backup API của SQLite), giữ 30 bản gần nhất.
- File được phép sửa: `src/db/**`, `src/server/**`, `drizzle/**`, `drizzle.config.ts`, `scripts/migrate.ts`, `scripts/seed.ts`, `scripts/reset.ts`, `scripts/backup.ts`.
- Tiêu chí hoàn thành: `npm run db:reset` -> không lỗi; `npm run test:db` (Vitest, file SQLite tạm) -> đạt, gồm: chặn trùng GV và trùng lớp trong TKB; xóa mục đang được dùng bị từ chối; `requireAdmin` từ chối GV, người chưa đăng nhập, tài khoản bị khóa; `canMarkAttendance` đúng cho GV trực, GV chủ nhiệm, GV không liên quan; bản sao lưu mở được và đủ số dòng; `db:reset` từ chối đường dẫn lạ.
- Phụ thuộc: T1.

## Task T3: Logic nghiệp vụ thuần
- Mục tiêu: hàm thuần và unit test trong `src/domain/`:
  - `workload.ts`: `computeWorkload` (định mức, giảm kiêm nhiệm, tổng tiết, số tiết thừa/thiếu theo tuần và học kỳ, cảnh báo quá 2 nhiệm vụ; vượt định mức là trạng thái hợp lệ, không phải lỗi), `checkCurriculumCoverage` (lớp/môn thiếu, đủ, thừa tiết).
  - `timetable.ts`: `findPlacementConflicts` (trùng lớp, trùng GV, vượt số tiết phân công), `remainingPeriods`, `activeVersion(versions, date)`.
  - `substitution.ts`: `affectedSlots`, `suggestSubstitutes` (loại người đang nghỉ, đang dạy, đang trực trùng giờ; ưu tiên cùng môn, cùng tổ, đang dạy lớp đó, ít tiết hơn; trả kèm lý do).
  - `boarding.ts`: `findDutyConflicts` (trùng ca, trùng giờ dạy theo `period_times`, đang nghỉ), `copyWeek`, `summarizeDutyPay`.
  - `meals.ts`: `mealCounts` theo lớp và theo phòng ăn.
  - `dates.ts`: tuần, thứ (2-7, Chủ nhật), tháng.
- File được phép sửa: `src/domain/**`.
- Tiêu chí hoàn thành: `npx vitest run src/domain --coverage` -> đạt, độ phủ dòng từ 90%; `grep -rnE "from ['\"](next|react|drizzle|better|@/db|@/server)" src/domain` -> rỗng.
- Phụ thuộc: T1. Song song với T2.

## Task T4: Đăng nhập, phân quyền, khung giao diện
- Mục tiêu: route Better Auth `/api/auth/[...all]`, `proxy.ts` chuyển người chưa đăng nhập về `/dang-nhap`, đăng xuất, đổi mật khẩu, giới hạn số lần đăng nhập sai; layout admin (menu đủ mọi trang trong plan, bộ chọn học kỳ) và layout GV (menu dưới trên điện thoại); `/tai-khoan` để BGH tạo, khóa, đặt lại mật khẩu tài khoản GV; script `scripts/create-admin.ts` nhập mật khẩu ẩn từ bàn phím.
- File được phép sửa: `src/proxy.ts`, `src/lib/**`, `src/app/api/auth/**`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/(auth)/**`, `src/app/(admin)/layout.tsx`, `src/app/(admin)/tai-khoan/**`, `src/app/(teacher)/layout.tsx`, `src/components/nav/**`, `src/features/auth/**`, `scripts/create-admin.ts`, `e2e/auth.spec.ts`, `e2e/helpers/**`.
- Tiêu chí hoàn thành: `npx playwright test e2e/auth.spec.ts` -> đạt (chưa đăng nhập bị chuyển về `/dang-nhap`; GV vào trang admin bị chặn; tài khoản bị khóa không vào được; gọi API đăng ký trực tiếp bị từ chối); sau `npm run build`, `grep -rE "BETTER_AUTH_SECRET|better-sqlite3" .next/static` -> rỗng.
- Phụ thuộc: T2.

## Task T5: Danh mục và nhân sự
- Mục tiêu: thêm/sửa/xóa cho `/danh-muc` (tab năm học và học kỳ, tổ, môn, chương trình dạng lưới khối x môn, lớp, khung giờ, loại kiêm nhiệm) và `/nhan-su` (thông tin, môn dạy, kiêm nhiệm, định mức riêng, ngừng hoạt động). Xóa mục đang được dùng thì báo lý do bằng tiếng Việt.
- File được phép sửa: `src/features/catalog/**`, `src/features/staff/**`, `src/app/(admin)/danh-muc/**`, `src/app/(admin)/nhan-su/**`, `e2e/catalog.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3105 npx playwright test e2e/catalog.spec.ts` -> đạt.
- Phụ thuộc: T4.

## Task T14: Nền cho phân công theo ngày và ngày nghỉ
- Mục tiêu:
  - Schema và migration cho `school_holidays` và hai cột ngày của `teaching_assignments`. Thêm cột bằng `ALTER TABLE ... ADD` kèm CHECK trên cột, không dựng lại bảng (xem `src/db/triggers.ts`); snapshot Drizzle phải khớp schema. Dữ liệu mẫu có vài ngày nghỉ, không rơi vào tuần 11-16/01/2027 mà E2E đang dùng.
  - `src/server/holidays.ts`: `loadHolidays(db)`.
  - Domain: `isHoliday`, `holidayOn`, `teachingDays`; `isAssignmentActive`, `assignmentsOverlap`; `ScheduleData` bắt buộc có `holidays`, `slotsOn` trả rỗng vào ngày nghỉ (`versionOn` giữ nguyên); `computeWorkload`, `computeSchoolWorkloads`, `checkCurriculumCoverage` nhận ngày tính và tính tổng học kỳ theo quy tắc trên; `coverageChanges` nêu mọi thời điểm trong học kỳ mà lớp/môn bị thiếu hoặc thừa; `suggestSubstitutes` chỉ xét phân công còn hiệu lực ngày đó; `findDutyConflicts` thêm mã `holiday`; `mealCounts` nhận `holidays`, trả 0 suất kèm tên ngày nghỉ; `listTimetableIssues` thêm lỗi `assignment_inactive` (tiết của phân công không còn hiệu lực vào ngày áp dụng) và cảnh báo phân công kết thúc giữa thời gian áp dụng.
  - Nơi đang gọi các hàm này chỉ được sửa tối thiểu để truyền dữ liệu mới, không đổi giao diện.
- File được phép sửa: `src/db/**`, `drizzle/**`, `src/domain/**`, `src/server/holidays.ts`, và phần truyền dữ liệu trong `src/features/{boarding-duty,boarding-students,substitutions,timetable,staff}/{queries,actions}.ts`.
- Tiêu chí hoàn thành: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db` -> đạt, có test cho: nâng cấp từ một file SQLite có dữ liệu ở migration cũ mà không mất dòng nào; đổi GV giữa kỳ thì tổng tiết học kỳ của hai GV cộng lại đúng bằng một người dạy trọn; phân công trọn kỳ không đổi số khi thêm ngày nghỉ; độ phủ dòng `src/domain` từ 90%.
- Phụ thuộc: T2, T3, T7, T8, T9, T10.

## Task T15: Danh mục ngày nghỉ và áp dụng cho bán trú
- Mục tiêu:
  - Tab "Ngày nghỉ" ở `/danh-muc` (thêm, sửa, xóa; nằm trong năm học, không chồng nhau). Có lượt trực đã xác nhận trong khoảng đó thì từ chối và nêu ngày; có lượt trực dự kiến, dạy thay hoặc điểm danh thì hỏi lại kèm số lượng. Sửa ngày năm học mà ngày nghỉ rơi ra ngoài thì từ chối.
  - Lịch trực: cột ngày nghỉ hiện tên, không xếp và không xác nhận được, chép tuần tự bỏ qua, không đếm vào lượt chưa xác nhận.
  - Điểm danh (BGH và GV) và suất ăn: ngày nghỉ hiện tên, không lưu được, kể cả gọi thẳng Server Action.
- File được phép sửa: `src/features/catalog/**`, `src/app/(admin)/danh-muc/**`, `src/features/boarding-duty/**`, `src/features/boarding-students/**`, `src/app/(admin)/ban-tru/**`, `src/app/(teacher)/diem-danh/**`, `e2e/catalog.spec.ts`, `e2e/boarding-duty.spec.ts`, `e2e/boarding-students.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3115 npx playwright test e2e/catalog.spec.ts e2e/boarding-duty.spec.ts e2e/boarding-students.spec.ts` -> đạt (thêm ngày nghỉ thì suất ăn về 0, bỏ đi thì trở lại số cũ).
- Phụ thuộc: T14. Song song với T16.

## Task T16: Áp dụng cho thời khóa biểu, dạy thay, nhân sự
- Mục tiêu:
  - TKB: `loadAssignments` lấy phân công còn hiệu lực vào `effectiveFrom`, cộng phân công đang có tiết trong bản; đánh dấu tiết của phân công hết hiệu lực; không cho công bố khi còn tiết như vậy. Sửa luôn điểm 3 của T7.
  - `src/features/timetable/replacement.ts` cho T6 gọi trong transaction: từ bản đã công bố áp dụng vào ngày đổi, tạo bản nháp có hiệu lực từ ngày đó, chuyển tiết của phân công cũ sang phân công mới; tiết bị trùng giờ của GV mới thì để lại trong danh sách chưa xếp và trả về lý do.
  - Dạy thay: ngày nghỉ không liệt kê tiết, không gán được, không vào tổng tháng; lượt đã ghi trước khi có ngày nghỉ không bị xóa và không báo "cần xem lại".
  - Nhân sự: khối lượng tiết ở trang chi tiết tính tại hôm nay và nêu tổng học kỳ.
- File được phép sửa: `src/features/timetable/**`, `src/features/substitutions/**`, `src/features/staff/**`, `src/app/(admin)/{thoi-khoa-bieu,day-thay,nhan-su}/**`, `e2e/timetable.spec.ts`, `e2e/substitutions.spec.ts`.
- Tiêu chí hoàn thành: `npx vitest run src/features` và `PORT=3116 npx playwright test e2e/timetable.spec.ts e2e/substitutions.spec.ts` -> đạt.
- Phụ thuộc: T14. Song song với T15.

## Task T6: Phân công giảng dạy
- Mục tiêu: `/phan-cong` gồm:
  - Lưới lớp x môn tại một ngày chọn được: mỗi ô một hoặc nhiều GV kèm số tiết, lọc GV theo chuyên môn, tô màu ô thiếu/thừa tiết, dấu cho ô sắp đổi GV. Danh sách lớp/môn thiếu hoặc thừa ở bất kỳ thời điểm nào của học kỳ.
  - "Đổi giáo viên từ ngày", cho một phân công hoặc nhiều phân công của cùng một GV trong một lần: đóng phân công cũ, mở phân công mới; nếu TKB đã công bố có tiết bị ảnh hưởng thì hỏi lại kèm số tiết rồi tạo bản nháp TKB (hàm ở T16), không tự công bố.
  - Sửa thẳng GV hoặc số tiết là sửa nhầm lẫn cho cả thời gian phân công: đã có trong TKB thì nêu số tiết bị ảnh hưởng và hỏi lại; đã có dạy thay thì từ chối và gợi ý "Đổi giáo viên từ ngày".
  - Xóa: tiết chỉ nằm trong bản nháp thì hỏi lại rồi gỡ; nằm trong bản đã công bố thì từ chối, gợi ý đặt ngày kết thúc.
  - Tab "Theo giáo viên": tổng tiết, giảm trừ, thừa/thiếu mỗi tuần tại ngày chọn và cả học kỳ.
  - Chép phân công từ học kỳ 1 sang học kỳ 2 cùng năm học: lấy phân công còn hiệu lực ngày cuối học kỳ nguồn, bỏ qua ô đã có; môn chỉ có một GV thì lấy số tiết theo chương trình của học kỳ mới.
- File được phép sửa: `src/features/assignments/**`, `src/app/(admin)/phan-cong/**`, `e2e/assignments.spec.ts`, `src/features/timetable/replacement.ts` và test của nó (chỉ để sửa tiếp vào bản nháp đang có).
- Tiêu chí hoàn thành: `PORT=3106 npx playwright test e2e/assignments.spec.ts` -> đạt (tổng tiết và thừa/thiếu đúng số; GV 24 tiết vẫn lưu được và hiện "vượt 4 tiết"; đổi GV từ ngày D thì trước D tính cho GV cũ, từ D tính cho GV mới, và có bản nháp TKB để công bố).
- Phụ thuộc: T14, T16.

## Task T7: Thời khóa biểu
- Mục tiêu: `/thoi-khoa-bieu`: quản lý bản nháp/công bố/nhân bản; xem theo lớp, theo GV, toàn trường; xếp bằng cách chọn tiết còn lại rồi bấm vào ô, ô không xếp được hiện lý do; đổi chỗ hai tiết; danh sách tiết chưa xếp; công bố khi còn tiết thiếu thì hỏi lại. Bản đã công bố không sửa trực tiếp, phải nhân bản.
- File được phép sửa: `src/features/timetable/**`, `src/app/(admin)/thoi-khoa-bieu/**`, `e2e/timetable.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3107 npx playwright test e2e/timetable.spec.ts` -> đạt (trùng GV bị chặn ở cả giao diện lẫn Server Action; công bố xong GV mới thấy).
- Phụ thuộc: T3, T4.

## Task T8: Nghỉ phép và dạy thay
- Mục tiêu: `/day-thay`: ghi nhận GV nghỉ, tự liệt kê tiết dạy và ca trực bán trú bị ảnh hưởng, gợi ý người dạy thay kèm lý do, gán hoặc bỏ gán; bảng dạy thay theo ngày/tuần có bản in; tổng số tiết dạy thay của từng GV theo tháng.
- File được phép sửa: `src/features/substitutions/**`, `src/app/(admin)/day-thay/**`, `e2e/substitutions.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3108 npx playwright test e2e/substitutions.spec.ts` -> đạt (người đang có tiết không được gợi ý và không gán được).
- Phụ thuộc: T3, T4. Song song với T7, T10.

## Task T9: Trực bán trú và công trực
- Mục tiêu: `/ban-tru/truc` (lưới tuần: ngày x ca x phòng, gán GV/bảo mẫu, cảnh báo trùng, chép tuần trước, xác nhận đã trực/vắng), `/ban-tru/cong-truc` (tổng buổi và tiền theo tháng, theo người và loại ca), `/ban-tru/cau-hinh` (phòng, loại ca, đơn giá).
- File được phép sửa: `src/features/boarding-duty/**`, `src/app/(admin)/ban-tru/truc/**`, `src/app/(admin)/ban-tru/cong-truc/**`, `src/app/(admin)/ban-tru/cau-hinh/**`, `e2e/boarding-duty.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3109 npx playwright test e2e/boarding-duty.spec.ts` -> đạt (đổi đơn giá không làm đổi tiền của lượt đã xác nhận).
- Phụ thuộc: T3, T4.

## Task T10: Học sinh bán trú và điểm danh
- Mục tiêu: `/ban-tru/hoc-sinh` (danh sách, đăng ký bán trú theo thứ, phòng ăn/ngủ, ghi chú ăn kiêng, nhập từ Excel có xem trước và báo lỗi từng dòng, tải file mẫu), `/ban-tru/diem-danh` cho BGH và `/diem-danh` cho GV dùng chung component (mặc định có mặt, chạm để đổi, lưu cả danh sách), bảng suất ăn theo ngày. Giới hạn file nhập 2 MB, 2.000 dòng.
- File được phép sửa: `src/features/boarding-students/**`, `src/app/(admin)/ban-tru/hoc-sinh/**`, `src/app/(admin)/ban-tru/diem-danh/**`, `src/app/(teacher)/diem-danh/**`, `e2e/boarding-students.spec.ts`, `e2e/fixtures/students*.xlsx`.
- Tiêu chí hoàn thành: `PORT=3110 npx playwright test e2e/boarding-students.spec.ts` -> đạt (báo vắng thì suất ăn giảm; GV không có ca không điểm danh được; file có dòng lỗi báo đúng số dòng).
- Phụ thuộc: T3, T4.

## Task T11: Xuất Excel
- Mục tiêu: các route ở "Hợp đồng xuất Excel", có kiểm tra quyền admin, tiêu đề trường/học kỳ, kẻ bảng, khổ in A4 ngang, tên file không dấu. Chuỗi bắt đầu bằng `=`, `+`, `-`, `@` phải ghi dạng văn bản, không thành công thức.
- File được phép sửa: `src/app/api/export/**`, `src/features/export/**`, `e2e/export.spec.ts`.
- Tiêu chí hoàn thành: `npx vitest run src/features/export` -> đạt (đọc lại file bằng ExcelJS, đối chiếu ô và tổng); gọi route bằng tài khoản GV -> 403.
- Phụ thuộc: T6, T7, T8, T9, T10.

## Task T12: Lịch của tôi và trang tổng quan
- Mục tiêu: `/lich-cua-toi` cho GV (tuần hiện tại: tiết dạy, tiết dạy thay, ca trực; công trực trong tháng; tối ưu cho điện thoại) và `/tong-quan` cho BGH (GV thừa/thiếu tiết, lớp/môn chưa đủ phân công, tiết hôm nay chưa có người dạy thay, ca trực hôm nay, suất ăn hôm nay).
- File được phép sửa: `src/features/my-schedule/**`, `src/features/dashboard/**`, `src/app/(teacher)/lich-cua-toi/**`, `src/app/(admin)/tong-quan/**`, `e2e/overview.spec.ts`.
- Tiêu chí hoàn thành: `PORT=3112 npx playwright test e2e/overview.spec.ts` -> đạt, có trường hợp khung 375px không cuộn ngang.
- Phụ thuộc: T7, T8, T9, T10. Song song với T11.

## Task T17: Các điểm còn treo của thời khóa biểu, dạy thay, phân công
- Mục tiêu:
  1. Chặn công bố khi làm mất lượt dạy thay đã diễn ra: chuyển `hasEnded` từ `features/substitutions/rules.ts` sang `@/domain`, ném `ActionError` nêu các lượt đó và ngày hiệu lực sớm nhất dùng được. Lượt chưa diễn ra vẫn hỏi lại như cũ.
  2. Tiêu điểm không rơi về body sau "Bỏ chọn", công bố, thu hồi, xóa bản nháp.
  3. Câu hỏi công bố: phần danh sách bị ẩn đổi thì phải hỏi lại; nêu thêm tiết mới rơi vào ngày GV nghỉ mà chưa có người dạy thay.
  4. Tách phần công bố khỏi `timetable/actions.ts`.
  5. Xóa hoặc sửa đơn nghỉ mà có lượt dạy thay đang nằm trong ngày nghỉ của trường thì nêu số lượt đó trong câu hỏi lại; lượt không còn đơn nghỉ không được vào cột đã dạy khi ngày nghỉ được bỏ sau đó.
  6. "Đổi giáo viên từ ngày" giao được cho GV đang dạy cùng lớp-môn (KHTN nhiều người): từ ngày đổi, GV đó có một phân công với tổng số tiết của hai phần; tiết TKB của cả hai phần chuyển theo trong cùng một bản nháp.
- File được phép sửa: `src/features/timetable/**`, `src/features/substitutions/**`, `src/features/assignments/**`, `src/domain/**` (chỉ để thêm `hasEnded`), `e2e/timetable.spec.ts`, `e2e/substitutions.spec.ts`, `e2e/assignments.spec.ts`. Không đổi chữ ký các hàm mà T11, T12 dùng.
- Tiêu chí hoàn thành: `npx vitest run src/features src/domain` và `PORT=3117 npx playwright test e2e/timetable.spec.ts e2e/substitutions.spec.ts e2e/assignments.spec.ts` -> đạt.
- Phụ thuộc: T6, T16. Song song với T11, T12.

## Task T13: Kiểm tra toàn luồng và tài liệu
- Mục tiêu: một spec đi trọn luồng phân công -> TKB -> công bố -> GV nghỉ -> dạy thay -> trực -> điểm danh -> xuất Excel; `README.md` tiếng Việt: chạy trên máy, nhập dữ liệu thật, đưa lên VPS hoặc máy của trường (systemd, Caddy cấp HTTPS), tạo admin đầu tiên, sao lưu hằng ngày và cách khôi phục. Thêm test quét mã: mọi hàm export trong `queries.ts`, `actions.ts` và route `/api/export` đều gọi hàm kiểm tra quyền.
- File được phép sửa: `e2e/full-flow.spec.ts`, `src/server/authz-coverage.test.ts`, `README.md`.
- Tiêu chí hoàn thành: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:db` chạy đồng thời; sau đó `npm run build`, rồi `npm run test:e2e` -> đều đạt.
- Phụ thuộc: tất cả.

---

## Thứ tự thực hiện
| Đợt | Task | Ghi chú |
|---|---|---|
| 1 | T1 | |
| 2 | T2, T3 | Song song |
| 3 | T4 | |
| 4 | T5, T9 | Song song |
| 5 | T7, T8, T10 | Song song |
| 6 | T14 | |
| 7 | T15, T16 | Song song |
| 8 | T6 | |
| 9 | T11, T12, T17 | Song song |
| 10 | T13 | |

**Model:** T2, T3, T7, T8, T14, T16, T17 là phần khó, giao `worker` chạy Opus. Các task còn lại giao `worker` chạy Sonnet; task nào lỗi 2 lần thì chuyển sang Opus.

Sau mỗi task: `reviewer` kiểm tra, đạt thì `codegraph sync` và commit trên máy (không push).

## Cần bạn đồng ý riêng, không tự làm
Đưa trang web lên VPS hay máy chủ của trường, mua tên miền, đẩy code lên GitHub.
