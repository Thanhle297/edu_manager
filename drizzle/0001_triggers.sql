-- Ràng buộc liên quan nhiều bảng. Danh sách trigger, mã lỗi và cách giữ trigger khi drizzle-kit dựng
-- lại bảng: xem src/db/triggers.ts.

-- Chủ nhiệm phải có lớp, nhiệm vụ khác thì để trống lớp.
CREATE TRIGGER staff_duties_homeroom_insert
BEFORE INSERT ON staff_duties
BEGIN
	SELECT RAISE(ABORT, 'edu:homeroom_requires_class')
	WHERE NEW.class_id IS NULL
		AND (SELECT is_homeroom FROM duty_types WHERE id = NEW.duty_type_id) = 1;
	SELECT RAISE(ABORT, 'edu:class_only_for_homeroom')
	WHERE NEW.class_id IS NOT NULL
		AND (SELECT is_homeroom FROM duty_types WHERE id = NEW.duty_type_id) = 0;
END;
--> statement-breakpoint
CREATE TRIGGER staff_duties_homeroom_update
BEFORE UPDATE OF duty_type_id, class_id ON staff_duties
BEGIN
	SELECT RAISE(ABORT, 'edu:homeroom_requires_class')
	WHERE NEW.class_id IS NULL
		AND (SELECT is_homeroom FROM duty_types WHERE id = NEW.duty_type_id) = 1;
	SELECT RAISE(ABORT, 'edu:class_only_for_homeroom')
	WHERE NEW.class_id IS NOT NULL
		AND (SELECT is_homeroom FROM duty_types WHERE id = NEW.duty_type_id) = 0;
END;
--> statement-breakpoint
CREATE TRIGGER duty_types_homeroom_update
BEFORE UPDATE OF is_homeroom ON duty_types
WHEN NEW.is_homeroom <> OLD.is_homeroom
	AND EXISTS (SELECT 1 FROM staff_duties WHERE duty_type_id = OLD.id)
BEGIN
	SELECT RAISE(ABORT, 'edu:duty_type_in_use');
END;
--> statement-breakpoint

-- Phân công của tiết TKB phải cùng học kỳ với bản TKB. So bằng `<>` để khi trỏ tới dòng không tồn tại
-- thì vẫn nhận lỗi khóa ngoại thông thường.
CREATE TRIGGER timetable_slots_semester_insert
BEFORE INSERT ON timetable_slots
WHEN (SELECT semester_id FROM teaching_assignments WHERE id = NEW.assignment_id)
	<> (SELECT semester_id FROM timetable_versions WHERE id = NEW.version_id)
BEGIN
	SELECT RAISE(ABORT, 'edu:slot_semester_mismatch');
END;
--> statement-breakpoint
CREATE TRIGGER timetable_slots_semester_update
BEFORE UPDATE OF version_id, assignment_id ON timetable_slots
WHEN (SELECT semester_id FROM teaching_assignments WHERE id = NEW.assignment_id)
	<> (SELECT semester_id FROM timetable_versions WHERE id = NEW.version_id)
BEGIN
	SELECT RAISE(ABORT, 'edu:slot_semester_mismatch');
END;
--> statement-breakpoint
CREATE TRIGGER teaching_assignments_semester_update
BEFORE UPDATE OF semester_id ON teaching_assignments
WHEN NEW.semester_id <> OLD.semester_id
	AND EXISTS (SELECT 1 FROM timetable_slots WHERE assignment_id = OLD.id)
BEGIN
	SELECT RAISE(ABORT, 'edu:slot_semester_mismatch');
END;
--> statement-breakpoint
CREATE TRIGGER timetable_versions_semester_update
BEFORE UPDATE OF semester_id ON timetable_versions
WHEN NEW.semester_id <> OLD.semester_id
	AND EXISTS (SELECT 1 FROM timetable_slots WHERE version_id = OLD.id)
BEGIN
	SELECT RAISE(ABORT, 'edu:slot_semester_mismatch');
END;
--> statement-breakpoint

-- Lượt dạy thay chép lại buổi, tiết và người vắng từ tiết TKB nên phải luôn khớp với tiết đó.
CREATE TRIGGER substitutions_slot_insert
BEFORE INSERT ON substitutions
WHEN EXISTS (
	SELECT 1 FROM timetable_slots
	WHERE id = NEW.slot_id
		AND (session <> NEW.session OR period <> NEW.period OR staff_id <> NEW.absent_staff_id)
)
BEGIN
	SELECT RAISE(ABORT, 'edu:substitution_slot_mismatch');
END;
--> statement-breakpoint
CREATE TRIGGER substitutions_slot_update
BEFORE UPDATE OF slot_id, session, period, absent_staff_id ON substitutions
WHEN EXISTS (
	SELECT 1 FROM timetable_slots
	WHERE id = NEW.slot_id
		AND (session <> NEW.session OR period <> NEW.period OR staff_id <> NEW.absent_staff_id)
)
BEGIN
	SELECT RAISE(ABORT, 'edu:substitution_slot_mismatch');
END;
--> statement-breakpoint
-- Chạy cả khi `staff_id` đổi do ON UPDATE CASCADE từ phân công: đổi GV sẽ làm sai lịch sử dạy thay.
CREATE TRIGGER timetable_slots_substituted_update
BEFORE UPDATE OF session, period, staff_id ON timetable_slots
WHEN (NEW.session <> OLD.session OR NEW.period <> OLD.period OR NEW.staff_id <> OLD.staff_id)
	AND EXISTS (SELECT 1 FROM substitutions WHERE slot_id = OLD.id)
BEGIN
	SELECT RAISE(ABORT, 'edu:slot_has_substitution');
END;
