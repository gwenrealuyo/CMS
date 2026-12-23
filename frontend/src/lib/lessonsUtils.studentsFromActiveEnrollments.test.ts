/**
 * Run: npx --yes tsx src/lib/lessonsUtils.studentsFromActiveEnrollments.test.ts
 */
import assert from "node:assert/strict";
import type { LessonStudentEnrollment } from "@/src/types/lesson";
import { studentsFromActiveEnrollments } from "./lessonsUtils";

function enrollment(
  overrides: Partial<LessonStudentEnrollment> & {
    studentId: number;
    teacherId?: number | null;
    active?: boolean;
  },
): LessonStudentEnrollment {
  return {
    id: overrides.studentId,
    student: {
      id: overrides.studentId,
      username: `student${overrides.studentId}`,
      first_name: "Student",
      last_name: String(overrides.studentId),
    },
    teacher:
      overrides.teacherId == null
        ? null
        : {
            id: overrides.teacherId,
            username: `teacher${overrides.teacherId}`,
          },
    commitment_signed: false,
    commitment_signed_at: null,
    commitment_signed_by: null,
    is_active: overrides.active ?? true,
    assigned_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

const rows = [
  enrollment({ studentId: 1, teacherId: 10 }),
  enrollment({ studentId: 2, teacherId: 11 }),
  enrollment({ studentId: 3, teacherId: 10, active: false }),
  enrollment({ studentId: 1, teacherId: 10 }),
];

assert.deepEqual(
  studentsFromActiveEnrollments(rows).map((student) => student.id),
  [1, 2],
);
assert.deepEqual(
  studentsFromActiveEnrollments(rows, 10).map((student) => student.id),
  [1],
);
assert.deepEqual(
  studentsFromActiveEnrollments(rows, "11").map((student) => student.id),
  [2],
);

console.log("studentsFromActiveEnrollments tests passed");
