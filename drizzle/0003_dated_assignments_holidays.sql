CREATE TABLE `school_holidays` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`school_year_id` integer NOT NULL,
	`name` text NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	FOREIGN KEY (`school_year_id`) REFERENCES `school_years`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "school_holidays_from_date_check" CHECK(from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(from_date) IS from_date),
	CONSTRAINT "school_holidays_to_date_check" CHECK(to_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(to_date) IS to_date),
	CONSTRAINT "school_holidays_range_check" CHECK(from_date <= to_date)
);
--> statement-breakpoint
CREATE INDEX `school_holidays_year_idx` ON `school_holidays` (`school_year_id`,`from_date`);--> statement-breakpoint
-- Viết tay thay cho bản dựng lại bảng mà drizzle-kit sinh ra: thêm cột tại chỗ thì giữ nguyên trigger,
-- khóa ngoại từ `timetable_slots` và mọi dòng đang có. Xem src/db/triggers.ts.
ALTER TABLE `teaching_assignments` ADD `from_date` text CONSTRAINT "teaching_assignments_from_date_check" CHECK(from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(from_date) IS from_date);--> statement-breakpoint
ALTER TABLE `teaching_assignments` ADD `to_date` text CONSTRAINT "teaching_assignments_to_date_check" CHECK(to_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(to_date) IS to_date) CONSTRAINT "teaching_assignments_range_check" CHECK(from_date <= to_date);--> statement-breakpoint
DROP INDEX `teaching_assignments_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `teaching_assignments_unique` ON `teaching_assignments` (`semester_id`,`class_id`,`subject_id`,`staff_id`,coalesce(from_date, ''));
