CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`password` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider_unique` ON `account` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `account_user_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `boarding_attendance` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`student_id` integer NOT NULL,
	`date` text NOT NULL,
	`status` text NOT NULL,
	`marked_by` text NOT NULL,
	FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`marked_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "boarding_attendance_date_check" CHECK(date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(date) IS date),
	CONSTRAINT "boarding_attendance_status_check" CHECK(status IN ('present', 'excused', 'unexcused'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `boarding_attendance_unique` ON `boarding_attendance` (`student_id`,`date`);--> statement-breakpoint
CREATE INDEX `boarding_attendance_date_idx` ON `boarding_attendance` (`date`);--> statement-breakpoint
CREATE INDEX `boarding_attendance_marked_by_idx` ON `boarding_attendance` (`marked_by`);--> statement-breakpoint
CREATE TABLE `boarding_duties` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`shift_id` integer NOT NULL,
	`location_id` integer NOT NULL,
	`staff_id` integer NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`rate_vnd_snapshot` integer,
	FOREIGN KEY (`shift_id`) REFERENCES `boarding_shifts`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`location_id`) REFERENCES `boarding_locations`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "boarding_duties_date_check" CHECK(date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(date) IS date),
	CONSTRAINT "boarding_duties_status_check" CHECK(status IN ('planned', 'done', 'absent')),
	CONSTRAINT "boarding_duties_rate_check" CHECK(typeof(rate_vnd_snapshot) IN ('integer', 'null') AND rate_vnd_snapshot >= 0),
	CONSTRAINT "boarding_duties_done_rate_check" CHECK(status <> 'done' OR rate_vnd_snapshot IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `boarding_duties_unique` ON `boarding_duties` (`date`,`shift_id`,`staff_id`);--> statement-breakpoint
CREATE INDEX `boarding_duties_staff_idx` ON `boarding_duties` (`staff_id`,`date`);--> statement-breakpoint
CREATE INDEX `boarding_duties_shift_idx` ON `boarding_duties` (`shift_id`);--> statement-breakpoint
CREATE INDEX `boarding_duties_location_idx` ON `boarding_duties` (`location_id`,`date`);--> statement-breakpoint
CREATE TABLE `boarding_enrollments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`student_id` integer NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text,
	`weekdays` text NOT NULL,
	`meal_location_id` integer,
	`sleep_location_id` integer,
	`diet_note` text,
	FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`meal_location_id`) REFERENCES `boarding_locations`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`sleep_location_id`) REFERENCES `boarding_locations`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "boarding_enrollments_from_date_check" CHECK(from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(from_date) IS from_date),
	CONSTRAINT "boarding_enrollments_to_date_check" CHECK(to_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(to_date) IS to_date),
	CONSTRAINT "boarding_enrollments_range_check" CHECK(from_date <= to_date),
	CONSTRAINT "boarding_enrollments_weekdays_check" CHECK(json_valid(weekdays) AND json_type(weekdays) = 'array' AND json_array_length(weekdays) BETWEEN 1 AND 7 AND weekdays NOT GLOB '*[^][2-8,]*' AND weekdays NOT GLOB '*[0-9][0-9]*')
);
--> statement-breakpoint
CREATE INDEX `boarding_enrollments_student_idx` ON `boarding_enrollments` (`student_id`,`from_date`);--> statement-breakpoint
CREATE INDEX `boarding_enrollments_meal_idx` ON `boarding_enrollments` (`meal_location_id`);--> statement-breakpoint
CREATE INDEX `boarding_enrollments_sleep_idx` ON `boarding_enrollments` (`sleep_location_id`);--> statement-breakpoint
CREATE TABLE `boarding_locations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`capacity` integer NOT NULL,
	CONSTRAINT "boarding_locations_kind_check" CHECK(kind IN ('an', 'ngu')),
	CONSTRAINT "boarding_locations_capacity_check" CHECK(typeof(capacity) IN ('integer', 'null') AND capacity >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `boarding_locations_name_unique` ON `boarding_locations` (`name`);--> statement-breakpoint
CREATE TABLE `boarding_shifts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`rate_vnd` integer NOT NULL,
	CONSTRAINT "boarding_shifts_kind_check" CHECK(kind IN ('an', 'ngu')),
	CONSTRAINT "boarding_shifts_start_time_check" CHECK(start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00'),
	CONSTRAINT "boarding_shifts_end_time_check" CHECK(end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time < '24:00'),
	CONSTRAINT "boarding_shifts_range_check" CHECK(start_time < end_time),
	CONSTRAINT "boarding_shifts_rate_check" CHECK(typeof(rate_vnd) IN ('integer', 'null') AND rate_vnd >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `boarding_shifts_name_unique` ON `boarding_shifts` (`name`);--> statement-breakpoint
CREATE TABLE `classes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`school_year_id` integer NOT NULL,
	`grade` integer NOT NULL,
	`name` text NOT NULL,
	`room` text,
	FOREIGN KEY (`school_year_id`) REFERENCES `school_years`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "classes_grade_check" CHECK(grade IN (6, 7, 8, 9))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `classes_year_name_unique` ON `classes` (`school_year_id`,`name`);--> statement-breakpoint
CREATE TABLE `curriculum` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`school_year_id` integer NOT NULL,
	`grade` integer NOT NULL,
	`subject_id` integer NOT NULL,
	`semester_number` integer NOT NULL,
	`periods_per_week` real NOT NULL,
	FOREIGN KEY (`school_year_id`) REFERENCES `school_years`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "curriculum_grade_check" CHECK(grade IN (6, 7, 8, 9)),
	CONSTRAINT "curriculum_semester_number_check" CHECK(semester_number IN (1, 2)),
	CONSTRAINT "curriculum_periods_check" CHECK(typeof(periods_per_week) IN ('integer', 'real') AND periods_per_week > 0 AND periods_per_week * 2 = CAST(periods_per_week * 2 AS INTEGER))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `curriculum_unique` ON `curriculum` (`school_year_id`,`semester_number`,`grade`,`subject_id`);--> statement-breakpoint
CREATE INDEX `curriculum_subject_idx` ON `curriculum` (`subject_id`);--> statement-breakpoint
CREATE TABLE `departments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `departments_name_unique` ON `departments` (`name`);--> statement-breakpoint
CREATE TABLE `duty_types` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`reduction` real NOT NULL,
	`is_homeroom` integer DEFAULT false NOT NULL,
	CONSTRAINT "duty_types_reduction_check" CHECK(typeof(reduction) IN ('integer', 'real') AND reduction >= 0 AND reduction * 2 = CAST(reduction * 2 AS INTEGER))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `duty_types_name_unique` ON `duty_types` (`name`);--> statement-breakpoint
CREATE TABLE `leaves` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`from_date` text NOT NULL,
	`to_date` text NOT NULL,
	`session` text,
	`reason` text,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "leaves_from_date_check" CHECK(from_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(from_date) IS from_date),
	CONSTRAINT "leaves_to_date_check" CHECK(to_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(to_date) IS to_date),
	CONSTRAINT "leaves_range_check" CHECK(from_date <= to_date),
	CONSTRAINT "leaves_session_check" CHECK(session IN ('S', 'C'))
);
--> statement-breakpoint
CREATE INDEX `leaves_staff_idx` ON `leaves` (`staff_id`,`from_date`);--> statement-breakpoint
CREATE INDEX `leaves_range_idx` ON `leaves` (`from_date`,`to_date`);--> statement-breakpoint
CREATE TABLE `period_times` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session` text NOT NULL,
	`period` integer NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	CONSTRAINT "period_times_session_check" CHECK(session IN ('S', 'C')),
	CONSTRAINT "period_times_period_check" CHECK(typeof(period) IN ('integer', 'null') AND period >= 1),
	CONSTRAINT "period_times_start_time_check" CHECK(start_time GLOB '[0-2][0-9]:[0-5][0-9]' AND start_time < '24:00'),
	CONSTRAINT "period_times_end_time_check" CHECK(end_time GLOB '[0-2][0-9]:[0-5][0-9]' AND end_time < '24:00'),
	CONSTRAINT "period_times_range_check" CHECK(start_time < end_time)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `period_times_unique` ON `period_times` (`session`,`period`);--> statement-breakpoint
CREATE TABLE `school_years` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	CONSTRAINT "school_years_start_date_check" CHECK(start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(start_date) IS start_date),
	CONSTRAINT "school_years_end_date_check" CHECK(end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(end_date) IS end_date),
	CONSTRAINT "school_years_range_check" CHECK(start_date <= end_date)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `school_years_name_unique` ON `school_years` (`name`);--> statement-breakpoint
CREATE TABLE `semesters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`school_year_id` integer NOT NULL,
	`number` integer NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`weeks` integer NOT NULL,
	`standard_periods` real DEFAULT 20 NOT NULL,
	`is_current` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`school_year_id`) REFERENCES `school_years`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "semesters_number_check" CHECK(number IN (1, 2)),
	CONSTRAINT "semesters_start_date_check" CHECK(start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(start_date) IS start_date),
	CONSTRAINT "semesters_end_date_check" CHECK(end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(end_date) IS end_date),
	CONSTRAINT "semesters_range_check" CHECK(start_date <= end_date),
	CONSTRAINT "semesters_weeks_check" CHECK(typeof(weeks) IN ('integer', 'null') AND weeks >= 1),
	CONSTRAINT "semesters_standard_periods_check" CHECK(typeof(standard_periods) IN ('integer', 'real') AND standard_periods >= 0 AND standard_periods * 2 = CAST(standard_periods * 2 AS INTEGER))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `semesters_year_number_unique` ON `semesters` (`school_year_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `semesters_current_unique` ON `semesters` (`is_current`) WHERE is_current = 1;--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`token` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	`impersonated_by` text,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_user_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `staff` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`full_name` text NOT NULL,
	`kind` text NOT NULL,
	`department_id` integer,
	`email` text,
	`phone` text,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "staff_kind_check" CHECK(kind IN ('teacher', 'boarding'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_code_unique` ON `staff` (`code`);--> statement-breakpoint
CREATE INDEX `staff_department_idx` ON `staff` (`department_id`);--> statement-breakpoint
CREATE TABLE `staff_duties` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`duty_type_id` integer NOT NULL,
	`semester_id` integer NOT NULL,
	`class_id` integer,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`duty_type_id`) REFERENCES `duty_types`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_duties_homeroom_unique` ON `staff_duties` (`semester_id`,`class_id`) WHERE class_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `staff_duties_staff_type_unique` ON `staff_duties` (`staff_id`,`semester_id`,`duty_type_id`) WHERE class_id IS NULL;--> statement-breakpoint
CREATE INDEX `staff_duties_staff_idx` ON `staff_duties` (`staff_id`,`semester_id`);--> statement-breakpoint
CREATE INDEX `staff_duties_semester_idx` ON `staff_duties` (`semester_id`);--> statement-breakpoint
CREATE INDEX `staff_duties_duty_type_idx` ON `staff_duties` (`duty_type_id`);--> statement-breakpoint
CREATE INDEX `staff_duties_class_idx` ON `staff_duties` (`class_id`);--> statement-breakpoint
CREATE TABLE `staff_quota_overrides` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`semester_id` integer NOT NULL,
	`standard_periods` real NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "staff_quota_overrides_periods_check" CHECK(typeof(standard_periods) IN ('integer', 'real') AND standard_periods >= 0 AND standard_periods * 2 = CAST(standard_periods * 2 AS INTEGER))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_quota_overrides_unique` ON `staff_quota_overrides` (`staff_id`,`semester_id`);--> statement-breakpoint
CREATE INDEX `staff_quota_overrides_semester_idx` ON `staff_quota_overrides` (`semester_id`);--> statement-breakpoint
CREATE TABLE `staff_subjects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`staff_id` integer NOT NULL,
	`subject_id` integer NOT NULL,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_subjects_unique` ON `staff_subjects` (`staff_id`,`subject_id`);--> statement-breakpoint
CREATE INDEX `staff_subjects_subject_idx` ON `staff_subjects` (`subject_id`);--> statement-breakpoint
CREATE TABLE `students` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`full_name` text NOT NULL,
	`birth_date` text,
	`gender` text,
	`class_id` integer NOT NULL,
	`parent_phone` text,
	`active` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "students_birth_date_check" CHECK(birth_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(birth_date) IS birth_date),
	CONSTRAINT "students_gender_check" CHECK(gender IN ('male', 'female'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `students_code_unique` ON `students` (`code`);--> statement-breakpoint
CREATE INDEX `students_class_idx` ON `students` (`class_id`);--> statement-breakpoint
CREATE TABLE `subjects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`short_name` text NOT NULL,
	`color` text NOT NULL,
	CONSTRAINT "subjects_color_check" CHECK(color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subjects_code_unique` ON `subjects` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `subjects_name_unique` ON `subjects` (`name`);--> statement-breakpoint
CREATE TABLE `substitutions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`slot_id` integer NOT NULL,
	`session` text NOT NULL,
	`period` integer NOT NULL,
	`absent_staff_id` integer NOT NULL,
	`substitute_staff_id` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`slot_id`) REFERENCES `timetable_slots`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`absent_staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`substitute_staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "substitutions_date_check" CHECK(date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(date) IS date),
	CONSTRAINT "substitutions_session_check" CHECK(session IN ('S', 'C')),
	CONSTRAINT "substitutions_period_check" CHECK(typeof(period) IN ('integer', 'null') AND period >= 1),
	CONSTRAINT "substitutions_staff_check" CHECK(absent_staff_id <> substitute_staff_id)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `substitutions_slot_unique` ON `substitutions` (`date`,`slot_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `substitutions_substitute_unique` ON `substitutions` (`date`,`session`,`period`,`substitute_staff_id`);--> statement-breakpoint
CREATE INDEX `substitutions_slot_idx` ON `substitutions` (`slot_id`);--> statement-breakpoint
CREATE INDEX `substitutions_absent_idx` ON `substitutions` (`absent_staff_id`,`date`);--> statement-breakpoint
CREATE INDEX `substitutions_substitute_idx` ON `substitutions` (`substitute_staff_id`,`date`);--> statement-breakpoint
CREATE TABLE `teaching_assignments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`semester_id` integer NOT NULL,
	`class_id` integer NOT NULL,
	`subject_id` integer NOT NULL,
	`staff_id` integer NOT NULL,
	`periods_per_week` real NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`class_id`) REFERENCES `classes`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`subject_id`) REFERENCES `subjects`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "teaching_assignments_periods_check" CHECK(typeof(periods_per_week) IN ('integer', 'real') AND periods_per_week > 0 AND periods_per_week * 2 = CAST(periods_per_week * 2 AS INTEGER))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teaching_assignments_unique` ON `teaching_assignments` (`semester_id`,`class_id`,`subject_id`,`staff_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `teaching_assignments_slot_key` ON `teaching_assignments` (`id`,`class_id`,`staff_id`);--> statement-breakpoint
CREATE INDEX `teaching_assignments_class_idx` ON `teaching_assignments` (`class_id`);--> statement-breakpoint
CREATE INDEX `teaching_assignments_subject_idx` ON `teaching_assignments` (`subject_id`);--> statement-breakpoint
CREATE INDEX `teaching_assignments_staff_idx` ON `teaching_assignments` (`staff_id`,`semester_id`);--> statement-breakpoint
CREATE TABLE `timetable_slots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version_id` integer NOT NULL,
	`weekday` integer NOT NULL,
	`session` text NOT NULL,
	`period` integer NOT NULL,
	`assignment_id` integer NOT NULL,
	`class_id` integer NOT NULL,
	`staff_id` integer NOT NULL,
	FOREIGN KEY (`version_id`) REFERENCES `timetable_versions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assignment_id`,`class_id`,`staff_id`) REFERENCES `teaching_assignments`(`id`,`class_id`,`staff_id`) ON UPDATE cascade ON DELETE restrict,
	CONSTRAINT "timetable_slots_weekday_check" CHECK(weekday IN (2, 3, 4, 5, 6, 7)),
	CONSTRAINT "timetable_slots_session_check" CHECK(session IN ('S', 'C')),
	CONSTRAINT "timetable_slots_period_check" CHECK(typeof(period) IN ('integer', 'null') AND period >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `timetable_slots_class_unique` ON `timetable_slots` (`version_id`,`weekday`,`session`,`period`,`class_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `timetable_slots_staff_unique` ON `timetable_slots` (`version_id`,`weekday`,`session`,`period`,`staff_id`);--> statement-breakpoint
CREATE INDEX `timetable_slots_assignment_idx` ON `timetable_slots` (`assignment_id`,`class_id`,`staff_id`);--> statement-breakpoint
CREATE INDEX `timetable_slots_staff_idx` ON `timetable_slots` (`staff_id`,`version_id`);--> statement-breakpoint
CREATE TABLE `timetable_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`semester_id` integer NOT NULL,
	`name` text NOT NULL,
	`effective_from` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	FOREIGN KEY (`semester_id`) REFERENCES `semesters`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "timetable_versions_effective_from_check" CHECK(effective_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(effective_from) IS effective_from),
	CONSTRAINT "timetable_versions_status_check" CHECK(status IN ('draft', 'published'))
);
--> statement-breakpoint
CREATE INDEX `timetable_versions_active_idx` ON `timetable_versions` (`semester_id`,`status`,`effective_from`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`role` text DEFAULT 'teacher' NOT NULL,
	`banned` integer DEFAULT false NOT NULL,
	`ban_reason` text,
	`ban_expires` integer,
	`staff_id` integer,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "user_role_check" CHECK(role IN ('admin', 'teacher'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_staff_unique` ON `user` (`staff_id`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);