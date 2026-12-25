import "server-only";

/**
 * Các ràng buộc liên quan nhiều bảng mà CHECK không diễn đạt được, viết bằng trigger trong
 * `drizzle/0001_triggers.sql`. Trigger báo lỗi `edu:<mã>`; nhận biết bằng `triggerViolation()`.
 *
 * LƯU Ý KHI VIẾT MIGRATION MỚI. drizzle-kit không biết tới trigger. Khi đổi cột hoặc CHECK của một
 * bảng, nó dựng lại bảng (tạo bảng mới, chép, xóa bảng cũ, đổi tên). Xóa bảng cũ làm mất trigger gắn
 * trên bảng đó; bước đổi tên dừng với lỗi "error in trigger ...: no such table" nếu còn trigger của
 * bảng khác nhắc tới nó. Cả sáu bảng dưới đây đều được nhắc tới nên migration sẽ dừng và hoàn tác,
 * không mất dữ liệu.
 *
 * Chỉ thêm cột (kể cả cột có CHECK) thì đừng dựng lại bảng: giữ snapshot, thay SQL sinh ra bằng
 * `ALTER TABLE ... ADD` viết tay như `drizzle/0003_dated_assignments_holidays.sql`. drizzle-kit còn viết
 * hỏng chỉ mục có biểu thức (`teaching_assignments_unique`), nên câu đó cũng phải viết tay.
 *
 * Buộc phải dựng lại thì thêm `DROP TRIGGER` cho mọi trigger dưới đây vào đầu migration đó và chép lại
 * các câu `CREATE TRIGGER` vào cuối. `runMigrations()` đối chiếu danh sách này, nên quên tạo lại là báo
 * lỗi.
 */
export const REQUIRED_TRIGGERS = [
  "staff_duties_homeroom_insert",
  "staff_duties_homeroom_update",
  "duty_types_homeroom_update",
  "timetable_slots_semester_insert",
  "timetable_slots_semester_update",
  "teaching_assignments_semester_update",
  "timetable_versions_semester_update",
  "substitutions_slot_insert",
  "substitutions_slot_update",
  "timetable_slots_substituted_update",
] as const;

export const TRIGGER_CODES = [
  /** Nhiệm vụ chủ nhiệm thiếu lớp. */
  "homeroom_requires_class",
  /** Nhiệm vụ không phải chủ nhiệm mà gắn lớp. */
  "class_only_for_homeroom",
  /** Đổi `is_homeroom` của loại nhiệm vụ đang có người giữ. */
  "duty_type_in_use",
  /** Phân công của tiết và bản TKB khác học kỳ. */
  "slot_semester_mismatch",
  /** Buổi, tiết hoặc người vắng của lượt dạy thay không khớp tiết trong TKB. */
  "substitution_slot_mismatch",
  /** Đổi buổi, tiết hoặc GV của tiết TKB đã có dạy thay (kể cả do đổi GV của phân công). */
  "slot_has_substitution",
] as const;

export type TriggerCode = (typeof TRIGGER_CODES)[number];
