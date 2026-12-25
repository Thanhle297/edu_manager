import "server-only";
import type { Db, DbTransaction } from "./client";
import * as data from "./seed-data";
import {
  boardingDuties,
  boardingEnrollments,
  boardingLocations,
  boardingShifts,
  classes,
  curriculum,
  departments,
  dutyTypes,
  periodTimes,
  schoolHolidays,
  schoolYears,
  semesters,
  staff,
  staffDuties,
  staffQuotaOverrides,
  staffSubjects,
  students,
  subjects,
  teachingAssignments,
  timetableSlots,
  timetableVersions,
} from "./schema";
import { buildTimetable, type Lesson, type SlotTime } from "./seed-timetable";

/** Số thứ tự trong tuần (2-6) của ngày thứ `index` trong `SEED_WEEK_DATES`. */
const weekdayAt = (index: number) => index + 2;

function idsBy<Row extends { id: number }, Key extends string | number>(
  rows: Row[],
  key: (row: Row) => Key,
): (value: Key) => number {
  const map = new Map(rows.map((row) => [key(row), row.id]));
  return (value) => {
    const found = map.get(value);
    if (found === undefined) throw new Error(`Dữ liệu mẫu tham chiếu mục không có: ${value}`);
    return found;
  };
}

/**
 * Ghi dữ liệu mẫu (không gồm tài khoản) trong một transaction. Từ chối khi đã có dữ liệu, để không
 * trộn dữ liệu giả vào dữ liệu thật của trường.
 */
export function seedDatabase(db: Db): void {
  db.transaction(
    (tx) => {
      if (tx.select({ id: schoolYears.id }).from(schoolYears).limit(1).get()) {
        throw new Error("Cơ sở dữ liệu đã có dữ liệu nên không ghi dữ liệu mẫu.");
      }
      const catalog = seedCatalog(tx);
      const people = seedStaff(tx, catalog);
      const slots = seedTeaching(tx, catalog, people);
      seedBoarding(tx, catalog, people, slots);
    },
    { behavior: "immediate" },
  );
}

type Catalog = ReturnType<typeof seedCatalog>;
type People = ReturnType<typeof seedStaff>;

function seedCatalog(tx: DbTransaction) {
  const year = tx.insert(schoolYears).values(data.SCHOOL_YEAR).returning().get();
  tx.insert(schoolHolidays)
    .values(data.HOLIDAYS.map((holiday) => ({ ...holiday, schoolYearId: year.id })))
    .run();
  const semesterId = idsBy(
    tx
      .insert(semesters)
      .values(data.SEMESTERS.map((semester) => ({ ...semester, schoolYearId: year.id })))
      .returning()
      .all(),
    (row) => row.number,
  );
  const departmentId = idsBy(
    tx.insert(departments).values(data.DEPARTMENTS.map((name) => ({ name }))).returning().all(),
    (row) => row.name,
  );
  const subjectId = idsBy(
    tx
      .insert(subjects)
      .values(
        data.SUBJECTS.map(({ code, name, shortName, color }) => ({ code, name, shortName, color })),
      )
      .returning()
      .all(),
    (row) => row.code,
  );
  tx.insert(curriculum)
    .values(
      data.SEMESTERS.flatMap(({ number }) =>
        data.GRADES.flatMap((grade) =>
          data.SUBJECTS.map(({ code }) => ({
            schoolYearId: year.id,
            grade,
            subjectId: subjectId(code),
            semesterNumber: number,
            periodsPerWeek: data.curriculumPeriods(code, grade, number),
          })),
        ),
      ),
    )
    .run();
  const classId = idsBy(
    tx
      .insert(classes)
      .values(data.CLASSES.map((item) => ({ ...item, schoolYearId: year.id })))
      .returning()
      .all(),
    (row) => row.name,
  );
  tx.insert(periodTimes).values([...data.PERIOD_TIMES]).run();
  const dutyTypeId = idsBy(
    tx.insert(dutyTypes).values([...data.DUTY_TYPES]).returning().all(),
    (row) => row.name,
  );
  return { semesterId, departmentId, subjectId, classId, dutyTypeId };
}

function seedStaff(tx: DbTransaction, catalog: Catalog) {
  const people = [
    ...data.TEACHERS.map((teacher) => ({
      code: teacher.code,
      fullName: teacher.name,
      kind: "teacher" as const,
      departmentId: teacher.department ? catalog.departmentId(teacher.department) : null,
    })),
    ...data.BOARDING_STAFF.map(({ code, name }) => ({
      code,
      fullName: name,
      kind: "boarding" as const,
      departmentId: null,
    })),
  ];
  const staffId = idsBy(
    tx
      .insert(staff)
      .values(
        people.map((person, index) => ({
          ...person,
          email: `${person.code.toLowerCase()}@example.com`,
          phone: `0900000${String(index + 1).padStart(3, "0")}`,
        })),
      )
      .returning()
      .all(),
    (row) => row.code,
  );

  tx.insert(staffSubjects)
    .values(
      data.TEACHERS.flatMap((teacher) =>
        teacher.subjects.map((code) => ({
          staffId: staffId(teacher.code),
          subjectId: catalog.subjectId(code),
        })),
      ),
    )
    .run();

  // Kiêm nhiệm và định mức riêng giữ nguyên cả năm.
  for (const { number } of data.SEMESTERS) {
    const semesterId = catalog.semesterId(number);
    tx.insert(staffDuties)
      .values(
        data.TEACHERS.flatMap((teacher) => [
          ...(teacher.homeroom
            ? [
                {
                  staffId: staffId(teacher.code),
                  dutyTypeId: catalog.dutyTypeId("Chủ nhiệm lớp"),
                  semesterId,
                  classId: catalog.classId(teacher.homeroom),
                },
              ]
            : []),
          ...(teacher.duties ?? []).map((duty) => ({
            staffId: staffId(teacher.code),
            dutyTypeId: catalog.dutyTypeId(duty),
            semesterId,
            classId: null,
          })),
        ]),
      )
      .run();
    tx.insert(staffQuotaOverrides)
      .values(
        data.TEACHERS.filter((teacher) => teacher.quota !== undefined).map((teacher) => ({
          staffId: staffId(teacher.code),
          semesterId,
          standardPeriods: teacher.quota!,
        })),
      )
      .run();
  }
  return { staffId };
}

/** Phân công học kỳ 2 và một bản TKB đã công bố xếp đủ số tiết. */
function seedTeaching(tx: DbTransaction, catalog: Catalog, { staffId }: People) {
  const semesterId = catalog.semesterId(2);
  const homeroomAssignments = data.TEACHERS.filter((teacher) => teacher.homeroom).map(
    (teacher) => ({
      subject: "HDTN" as const,
      staff: teacher.code,
      classes: [teacher.homeroom!],
      periods: 3,
    }),
  );
  const assignments = tx
    .insert(teachingAssignments)
    .values(
      [...data.SEMESTER_2_ASSIGNMENTS, ...homeroomAssignments].flatMap((item) =>
        item.classes.map((className) => ({
          semesterId,
          classId: catalog.classId(className),
          subjectId: catalog.subjectId(item.subject),
          staffId: staffId(item.staff),
          periodsPerWeek: item.periods,
        })),
      ),
    )
    .returning()
    .all();

  const homeroomSubjectId = catalog.subjectId("HDTN");
  // Chào cờ tiết 1 sáng thứ Hai và sinh hoạt lớp tiết 5 sáng thứ Sáu, đều do GVCN phụ trách.
  const homeroomSlots: SlotTime[] = [
    { weekday: 2, session: "S", period: 1 },
    { weekday: 6, session: "S", period: 5 },
  ];
  const lessons: Lesson[] = assignments.flatMap((assignment) =>
    Array.from({ length: assignment.periodsPerWeek }, (_, i) => ({
      assignmentId: assignment.id,
      classId: assignment.classId,
      subjectId: assignment.subjectId,
      staffId: assignment.staffId,
      fixed: assignment.subjectId === homeroomSubjectId ? homeroomSlots[i] : undefined,
    })),
  );
  const slotsByClass = new Map(
    data.CLASSES.map(({ name, grade }) => [catalog.classId(name), slotsOfGrade(grade)]),
  );

  const version = tx
    .insert(timetableVersions)
    .values({
      semesterId,
      name: "TKB số 1 học kỳ 2",
      effectiveFrom: data.SEED_WEEK_START,
      status: "published",
    })
    .returning()
    .get();
  return tx
    .insert(timetableSlots)
    .values(
      buildTimetable(lessons, slotsByClass).map((lesson) => ({
        versionId: version.id,
        weekday: lesson.weekday,
        session: lesson.session,
        period: lesson.period,
        assignmentId: lesson.assignmentId,
        classId: lesson.classId,
        staffId: lesson.staffId,
      })),
    )
    .returning()
    .all();
}

function slotsOfGrade(grade: number): SlotTime[] {
  const mornings = [2, 3, 4, 5, 6].flatMap((weekday) =>
    [1, 2, 3, 4, 5].map((period) => ({ weekday, session: "S" as const, period })),
  );
  const afternoons = data.AFTERNOONS[grade].flatMap(([weekday, periods]) =>
    Array.from({ length: periods }, (_, i) => ({ weekday, session: "C" as const, period: i + 1 })),
  );
  return [...mornings, ...afternoons];
}

function seedBoarding(
  tx: DbTransaction,
  catalog: Catalog,
  { staffId }: People,
  slots: (SlotTime & { staffId: number })[],
) {
  const locationId = idsBy(
    tx.insert(boardingLocations).values([...data.BOARDING_LOCATIONS]).returning().all(),
    (row) => row.name,
  );
  const shiftId = idsBy(
    tx.insert(boardingShifts).values([...data.BOARDING_SHIFTS]).returning().all(),
    (row) => row.kind,
  );
  const mealRooms = data.BOARDING_LOCATIONS.filter((location) => location.kind === "an");
  const sleepRooms = data.BOARDING_LOCATIONS.filter((location) => location.kind === "ngu");

  data.CLASSES.forEach(({ name, grade }, classIndex) => {
    const block = grade >= 8 ? 1 : 0;
    for (const { boarding, ...student } of data.studentsOfClass(classIndex, grade)) {
      const { id: studentId } = tx
        .insert(students)
        .values({ ...student, classId: catalog.classId(name) })
        .returning()
        .get();
      if (!boarding) continue;
      const sleepRoom = sleepRooms[block * 2 + (student.gender === "male" ? 0 : 1)];
      tx.insert(boardingEnrollments)
        .values({
          studentId,
          fromDate: data.SEMESTERS[0].startDate,
          toDate: data.SEMESTERS[1].endDate,
          weekdays: boarding.weekdays,
          mealLocationId: locationId(mealRooms[block].name),
          sleepLocationId: boarding.sleeps ? locationId(sleepRoom.name) : null,
          dietNote: boarding.dietNote,
        })
        .run();
    }
  });

  // Mỗi phòng ăn một bảo mẫu và một GV; phòng ngủ 1-2 do bảo mẫu, phòng ngủ 3-4 do GV.
  const reserved: string[] = [data.SEED_HOMEROOM_TEACHER.staffCode, data.SEED_DUTY_TEACHER.staffCode];
  const pool = data.TEACHERS.filter(
    // BGH (có định mức riêng) không xếp trực.
    (teacher) => teacher.quota === undefined && !reserved.includes(teacher.code),
  ).map((teacher) => teacher.code);
  let next = 0;

  /** Lấy lần lượt GV trong danh sách, bỏ qua người đã trực hôm đó hoặc đang dạy trùng giờ ca. */
  const pickTeacher = (weekday: number, kind: "an" | "ngu", busy: Set<string>): string => {
    const shift = data.BOARDING_SHIFTS.find((item) => item.kind === kind)!;
    for (let tried = 0; tried < pool.length; tried++) {
      const code = pool[next++ % pool.length];
      const teaching = slots.some((slot) => {
        if (slot.staffId !== staffId(code) || slot.weekday !== weekday) return false;
        const time = data.PERIOD_TIMES.find(
          (item) => item.session === slot.session && item.period === slot.period,
        )!;
        return time.startTime < shift.endTime && shift.startTime < time.endTime;
      });
      if (!teaching && !busy.has(code)) {
        busy.add(code);
        return code;
      }
    }
    throw new Error(`Không còn GV rảnh để trực thứ ${weekday}.`);
  };

  data.SEED_WEEK_DATES.forEach((date, index) => {
    const weekday = weekdayAt(index);
    const busy = new Set<string>();
    const isDutyTeacherDay = data.SEED_DUTY_TEACHER.dates.some((item) => item === date);
    const duties = [
      { kind: "an", room: mealRooms[0].name, staff: "BM01" },
      { kind: "an", room: mealRooms[0].name, staff: pickTeacher(weekday, "an", busy) },
      { kind: "an", room: mealRooms[1].name, staff: "BM02" },
      { kind: "an", room: mealRooms[1].name, staff: pickTeacher(weekday, "an", busy) },
      { kind: "ngu", room: sleepRooms[0].name, staff: "BM03" },
      { kind: "ngu", room: sleepRooms[1].name, staff: "BM04" },
      {
        kind: "ngu",
        room: data.SEED_DUTY_TEACHER.locationName,
        staff: isDutyTeacherDay ? data.SEED_DUTY_TEACHER.staffCode : pickTeacher(weekday, "ngu", busy),
      },
      { kind: "ngu", room: sleepRooms[3].name, staff: pickTeacher(weekday, "ngu", busy) },
    ] as const;
    tx.insert(boardingDuties)
      .values(
        duties.map((duty) => ({
          date,
          shiftId: shiftId(duty.kind),
          locationId: locationId(duty.room),
          staffId: staffId(duty.staff),
        })),
      )
      .run();
  });
}
