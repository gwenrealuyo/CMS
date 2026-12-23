from datetime import date, timedelta

from django.utils import timezone
from rest_framework.test import APITestCase

from apps.clusters.models import Cluster
from apps.evangelism.models import (
    EvangelismGroup,
    FollowUpTask,
    Prospect,
    VisitorFollowUpCase,
)
from apps.evangelism.visitor_follow_up import (
    OPEN_CASE_STATUSES,
    ensure_visitor_follow_up_case,
    touch_prospect_activity,
)
from apps.lessons.models import LessonStudentEnrollment
from apps.lessons.services import ensure_lesson_enrollment, stop_remaining_lessons
from apps.people.models import Branch, ModuleCoordinator, ModuleSetting, Person

CASES_URL = "/api/evangelism/visitor-follow-up-cases/"
TASKS_URL = "/api/evangelism/follow-up-tasks/"


class VisitorFollowUpWorkflowTests(APITestCase):
    def setUp(self):
        ModuleSetting.objects.update_or_create(
            module="EVANGELISM",
            defaults={"is_enabled": True},
        )
        ModuleSetting.objects.update_or_create(
            module="LESSONS",
            defaults={"is_enabled": True},
        )
        self.branch = Branch.objects.create(
            name="HQ VFU",
            code="HQ-VFU",
            is_headquarters=True,
            is_active=True,
        )
        baptism = date(2020, 1, 1)
        self.inviter = Person.objects.create_user(
            username="inviter_vfu",
            password="pass12345",
            first_name="Ivy",
            last_name="Inviter",
            role="MEMBER",
            status="ACTIVE",
            water_baptism_date=baptism,
            branch=self.branch,
        )
        self.other = Person.objects.create_user(
            username="other_vfu",
            password="pass12345",
            first_name="Other",
            last_name="Member",
            role="MEMBER",
            status="ACTIVE",
            water_baptism_date=baptism,
            branch=self.branch,
        )
        self.teacher = Person.objects.create_user(
            username="teacher_vfu",
            password="pass12345",
            first_name="Ted",
            last_name="Teacher",
            role="MEMBER",
            status="ACTIVE",
            water_baptism_date=baptism,
            branch=self.branch,
        )
        self.admin = Person.objects.create_user(
            username="admin_vfu",
            password="pass12345",
            first_name="Ada",
            last_name="Admin",
            role="ADMIN",
            status="ACTIVE",
            water_baptism_date=baptism,
            branch=self.branch,
        )

    def _invite_prospect(self, **kwargs):
        defaults = dict(
            first_name="Pat",
            last_name="Prospect",
            invited_by=self.inviter,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        defaults.update(kwargs)
        prospect = Prospect.objects.create(**defaults)
        ensure_visitor_follow_up_case(prospect)
        return prospect

    def test_auto_open_on_invited_create_helpers(self):
        from apps.evangelism.services import create_invited_prospect_for_evangelism_group
        from apps.evangelism.models import EvangelismGroup

        group = EvangelismGroup.objects.create(
            name="VFU Group",
            coordinator=self.inviter,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        prospect = create_invited_prospect_for_evangelism_group(
            group,
            first_name="New",
            last_name="Invite",
            invited_by=self.inviter,
        )
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)
        self.assertEqual(case.assigned_to_id, self.inviter.id)

    def test_invited_only_eligible_without_person(self):
        prospect = self._invite_prospect()
        self.assertIsNone(prospect.person_id)
        self.assertTrue(
            VisitorFollowUpCase.objects.filter(
                prospect=prospect,
                case_status=VisitorFollowUpCase.CaseStatus.OPEN,
            ).exists()
        )

    def test_close_on_active_enrollment_and_cancel_tasks(self):
        prospect = self._invite_prospect()
        from apps.evangelism.services import mark_prospect_attended

        mark_prospect_attended(prospect, activity_date=church_today_safe())
        prospect.refresh_from_db()
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)

        task = FollowUpTask.objects.create(
            prospect=prospect,
            case=case,
            assigned_to=self.inviter,
            task_type=FollowUpTask.TaskType.PHONE_CALL,
            due_date=church_today_safe() + timedelta(days=2),
            status=FollowUpTask.Status.PENDING,
        )
        ensure_lesson_enrollment(
            prospect.person,
            self.teacher,
            assigned_by=self.admin,
        )
        case.refresh_from_db()
        task.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)
        self.assertEqual(case.closed_reason, VisitorFollowUpCase.ClosedReason.ENROLLED)
        self.assertEqual(task.status, FollowUpTask.Status.CANCELLED)

    def test_reopen_when_enrollment_inactive(self):
        prospect = self._invite_prospect()
        from apps.evangelism.services import mark_prospect_attended

        mark_prospect_attended(prospect, activity_date=church_today_safe())
        ensure_lesson_enrollment(
            prospect.person,
            self.teacher,
            assigned_by=self.admin,
        )
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)

        stop_remaining_lessons(prospect.person)
        case.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)
        enrollment = LessonStudentEnrollment.objects.get(student=prospect.person)
        self.assertFalse(enrollment.is_active)

    def test_touch_activity_clears_needs_attention_window(self):
        old = church_today_safe() - timedelta(days=20)
        prospect = self._invite_prospect(
            last_activity_date=old,
            date_first_invited=old,
        )
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.client.force_authenticate(self.inviter)
        response = self.client.get(CASES_URL, {"needs_attention": "1", "scope": "mine"})
        self.assertEqual(response.status_code, 200)
        ids = [row["id"] for row in response.data["results"]]
        self.assertIn(case.id, ids)

        touch_prospect_activity(prospect, church_today_safe())
        response = self.client.get(CASES_URL, {"needs_attention": "1", "scope": "mine"})
        ids = [row["id"] for row in response.data["results"]]
        self.assertNotIn(case.id, ids)

    def test_other_task_requires_custom_label(self):
        prospect = self._invite_prospect()
        self.client.force_authenticate(self.inviter)
        response = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "OTHER",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        details = response.data.get("details") or response.data
        self.assertIn("custom_label", details)

        response = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "OTHER",
                "custom_label": "Send grocery invite",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data["custom_label"], "Send grocery invite")

    def test_member_sees_only_own_cases(self):
        own = self._invite_prospect(first_name="Own", last_name="Guest")
        other_prospect = Prospect.objects.create(
            first_name="Not",
            last_name="Mine",
            invited_by=self.other,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        ensure_visitor_follow_up_case(other_prospect)

        self.assertEqual(self.inviter.role, "MEMBER")
        self.client.force_authenticate(user=self.inviter)
        # Admin can list (sanity); then member scope.
        self.client.force_authenticate(user=self.admin)
        admin_ok = self.client.get(CASES_URL, {"scope": "branch"})
        self.assertEqual(admin_ok.status_code, 200, admin_ok.data)
        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine"})
        self.assertEqual(response.status_code, 200, response.data)
        ids = {row["prospect"]["id"] for row in response.data["results"]}
        self.assertIn(own.id, ids)
        self.assertNotIn(other_prospect.id, ids)

        other_case = VisitorFollowUpCase.objects.get(prospect=other_prospect)
        denied = self.client.patch(
            f"{CASES_URL}{other_case.id}/",
            {"remarks": "nope"},
            format="json",
        )
        self.assertEqual(denied.status_code, 404)

    def test_drop_off_closes_case(self):
        prospect = self._invite_prospect()
        self.client.force_authenticate(self.admin)
        response = self.client.post(
            f"/api/evangelism/prospects/{prospect.id}/mark_dropped_off/",
            {"reason": "NO_CONTACT"},
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)
        self.assertEqual(
            case.closed_reason, VisitorFollowUpCase.ClosedReason.DROPPED_OFF
        )

    def test_encoded_visitor_person_without_prospect_appears_on_my_visitors(self):
        """Person.inviter VISITOR with no Prospect still gets a case on list."""
        visitor = Person.objects.create_user(
            username="encoded_vfu_visitor",
            password="pass12345",
            first_name="Encoded",
            last_name="Visitor",
            role="VISITOR",
            status="ONGOING",
            inviter=self.inviter,
            date_first_attended=church_today_safe(),
            branch=self.branch,
        )
        self.assertFalse(Prospect.objects.filter(person=visitor).exists())

        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine"})
        self.assertEqual(response.status_code, 200, response.data)
        nested_ids = []
        for row in response.data["results"]:
            person = row["prospect"].get("person")
            if isinstance(person, dict):
                nested_ids.append(person.get("id"))
            elif person is not None:
                nested_ids.append(person)
        self.assertTrue(
            Prospect.objects.filter(person=visitor, invited_by=self.inviter).exists()
        )
        self.assertTrue(
            VisitorFollowUpCase.objects.filter(
                prospect__person=visitor,
                case_status=VisitorFollowUpCase.CaseStatus.OPEN,
            ).exists()
        )
        self.assertIn(visitor.id, nested_ids)

    def test_setting_person_inviter_opens_my_visitors_case_immediately(self):
        """Changing Person.inviter on a VISITOR opens a case without waiting for list."""
        from apps.evangelism.visitor_follow_up import (
            sync_visitor_follow_up_after_person_inviter_change,
        )

        visitor = Person.objects.create_user(
            username="inviter_change_vfu",
            password="pass12345",
            first_name="Soon",
            last_name="Invited",
            role="VISITOR",
            status="ONGOING",
            inviter=None,
            date_first_attended=church_today_safe(),
            branch=self.branch,
        )
        self.assertFalse(Prospect.objects.filter(person=visitor).exists())

        visitor.inviter = self.inviter
        visitor.save(update_fields=["inviter"])
        case = sync_visitor_follow_up_after_person_inviter_change(
            visitor, previous_inviter_id=None, updated_by=self.inviter
        )
        self.assertIsNotNone(case)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)
        self.assertEqual(case.assigned_to_id, self.inviter.id)
        self.assertTrue(
            Prospect.objects.filter(person=visitor, invited_by=self.inviter).exists()
        )

    def test_setting_member_inviter_does_not_open_my_visitors_case(self):
        from apps.evangelism.visitor_follow_up import (
            sync_visitor_follow_up_after_person_inviter_change,
        )

        member = Person.objects.create_user(
            username="member_inviter_vfu",
            password="pass12345",
            first_name="Already",
            last_name="Member",
            role="MEMBER",
            status="SEMIACTIVE",
            water_baptism_date=date(2020, 1, 1),
            inviter=None,
            branch=self.branch,
        )
        member.inviter = self.inviter
        member.save(update_fields=["inviter"])
        case = sync_visitor_follow_up_after_person_inviter_change(
            member, previous_inviter_id=None, updated_by=self.inviter
        )
        self.assertIsNone(case)
        self.assertFalse(Prospect.objects.filter(person=member).exists())

    def test_ensure_closes_case_when_linked_person_is_member(self):
        visitor = Person.objects.create_user(
            username="promo_vfu_visitor",
            password="pass12345",
            first_name="Promo",
            last_name="Visitor",
            role="VISITOR",
            status="ONGOING",
            inviter=self.inviter,
            branch=self.branch,
        )
        prospect = self._invite_prospect(
            first_name="Promo",
            last_name="Visitor",
            person=visitor,
        )
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)

        visitor.role = "MEMBER"
        visitor.status = "ACTIVE"
        visitor.water_baptism_date = date(2020, 1, 1)
        visitor.save(update_fields=["role", "status", "water_baptism_date"])

        result = ensure_visitor_follow_up_case(prospect)
        self.assertIsNone(result)
        case.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)
        self.assertEqual(case.closed_reason, VisitorFollowUpCase.ClosedReason.MANUAL)

        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine"})
        self.assertEqual(response.status_code, 200, response.data)
        ids = [row["id"] for row in response.data["results"]]
        self.assertNotIn(case.id, ids)

    def test_affiliations_include_sibling_prospect_evangelism_groups(self):
        from apps.evangelism.models import EvangelismGroup

        visitor = Person.objects.create_user(
            username="sib_vfu_visitor",
            password="pass12345",
            first_name="Sib",
            last_name="Visitor",
            role="VISITOR",
            status="ONGOING",
            inviter=self.inviter,
            date_first_attended=church_today_safe(),
            branch=self.branch,
        )
        group_a = EvangelismGroup.objects.create(
            name="Group Alpha",
            coordinator=self.inviter,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        group_b = EvangelismGroup.objects.create(
            name="Group Beta",
            coordinator=self.inviter,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        first = Prospect.objects.create(
            first_name="Sib",
            last_name="Visitor",
            invited_by=self.inviter,
            person=visitor,
            evangelism_group=group_a,
            pipeline_stage=Prospect.PipelineStage.ATTENDED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        ensure_visitor_follow_up_case(first)
        Prospect.objects.create(
            first_name="Sib",
            last_name="Visitor",
            invited_by=self.inviter,
            person=visitor,
            evangelism_group=group_b,
            pipeline_stage=Prospect.PipelineStage.ATTENDED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )

        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine"})
        self.assertEqual(response.status_code, 200, response.data)
        summary = self.client.get(f"{CASES_URL}summary/", {"scope": "mine"})
        self.assertEqual(summary.status_code, 200, summary.data)
        person_rows = [
            row
            for row in response.data["results"]
            if (row.get("prospect") or {}).get("first_name") == "Sib"
        ]
        self.assertEqual(len(person_rows), 1)
        names = {
            g.get("name") for g in person_rows[0]["affiliations"]["evangelism_groups"]
        }
        self.assertIn("Group Alpha", names)
        self.assertIn("Group Beta", names)
        self.assertEqual(summary.data["open_caseload"], response.data["count"])

    def test_my_visitors_dedupes_cases_for_same_person(self):
        from apps.evangelism.models import EvangelismGroup

        visitor = Person.objects.create_user(
            username="dup_vfu_visitor",
            password="pass12345",
            first_name="Dup",
            last_name="Visitor",
            role="VISITOR",
            status="ONGOING",
            inviter=self.inviter,
            date_first_attended=church_today_safe(),
            branch=self.branch,
        )
        first = Prospect.objects.create(
            first_name="Dup",
            last_name="Visitor",
            invited_by=self.inviter,
            person=visitor,
            pipeline_stage=Prospect.PipelineStage.ATTENDED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        ensure_visitor_follow_up_case(first)
        group = EvangelismGroup.objects.create(
            name="Dup Group",
            coordinator=self.inviter,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        second = Prospect.objects.create(
            first_name="Dup",
            last_name="Visitor",
            invited_by=self.inviter,
            person=visitor,
            evangelism_group=group,
            pipeline_stage=Prospect.PipelineStage.ATTENDED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        # Adding another group prospect must not open a second My visitors case.
        reused = ensure_visitor_follow_up_case(second)
        self.assertEqual(
            VisitorFollowUpCase.objects.filter(prospect__person=visitor).count(),
            1,
        )
        self.assertEqual(reused.prospect_id, first.id)

        # Legacy duplicate cases (if present) still collapse in the list.
        VisitorFollowUpCase.objects.create(
            prospect=second,
            assigned_to=self.inviter,
            case_status=VisitorFollowUpCase.CaseStatus.OPEN,
        )
        self.assertEqual(
            VisitorFollowUpCase.objects.filter(prospect__person=visitor).count(),
            2,
        )

        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine"})
        self.assertEqual(response.status_code, 200, response.data)
        person_rows = [
            row
            for row in response.data["results"]
            if (row.get("prospect") or {}).get("person")
            and (
                row["prospect"]["person"].get("id")
                if isinstance(row["prospect"]["person"], dict)
                else row["prospect"]["person"]
            )
            == visitor.id
        ]
        self.assertEqual(len(person_rows), 1)
        self.assertEqual(person_rows[0]["prospect"]["id"], second.id)
        summary = self.client.get(f"{CASES_URL}summary/", {"scope": "mine"})
        self.assertEqual(summary.status_code, 200, summary.data)
        self.assertEqual(summary.data["open_caseload"], response.data["count"])

    def test_affiliations_include_person_cluster_and_group_membership(self):
        from apps.clusters.models import Cluster
        from apps.evangelism.models import EvangelismGroup

        visitor = Person.objects.create_user(
            username="affil_vfu_visitor",
            password="pass12345",
            first_name="Affil",
            last_name="Visitor",
            role="VISITOR",
            status="ONGOING",
            inviter=self.inviter,
            date_first_attended=church_today_safe(),
            branch=self.branch,
        )
        cluster = Cluster.objects.create(
            name="East Affil",
            code="EAFF",
            branch=self.branch,
            is_active=True,
        )
        cluster.members.add(visitor)
        group = EvangelismGroup.objects.create(
            name="Hope Group Affil",
            coordinator=self.inviter,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        group.members.add(visitor)

        self.client.force_authenticate(user=self.inviter)
        response = self.client.get(CASES_URL, {"scope": "mine", "search": "Affil"})
        self.assertEqual(response.status_code, 200, response.data)
        row = next(
            (
                r
                for r in response.data["results"]
                if (r.get("prospect") or {}).get("first_name") == "Affil"
            ),
            None,
        )
        self.assertIsNotNone(row)
        affiliations = row["affiliations"]
        codes = {c.get("code") for c in affiliations["clusters"]}
        group_names = {g.get("name") for g in affiliations["evangelism_groups"]}
        self.assertIn("EAFF", codes)
        self.assertIn("Hope Group Affil", group_names)

    def test_task_create_sets_ongoing_and_complete_returns_open(self):
        prospect = self._invite_prospect()
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)

        self.client.force_authenticate(self.inviter)
        created = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "PHONE_CALL",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        case.refresh_from_db()
        self.assertEqual(
            case.case_status, VisitorFollowUpCase.CaseStatus.IN_PROGRESS
        )

        done = self.client.post(f"{TASKS_URL}{created.data['id']}/complete/")
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")
        self.assertEqual(done.data["completed_date"], str(church_today_safe()))
        self.assertEqual(done.data["completed_by"]["id"], self.inviter.id)
        case.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)

    def test_complete_task_accepts_date_completer_and_remarks(self):
        prospect = self._invite_prospect()
        self.client.force_authenticate(self.inviter)
        created = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "PHONE_CALL",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
                "notes": "Initial plan",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        task_id = created.data["id"]
        done_on = church_today_safe() - timedelta(days=2)

        done = self.client.post(
            f"{TASKS_URL}{task_id}/complete/",
            {
                "completed_date": str(done_on),
                "completed_by_id": self.other.id,
                "remarks": "Reached by phone",
            },
            format="json",
        )
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")
        self.assertEqual(done.data["completed_date"], str(done_on))
        self.assertEqual(done.data["completed_by"]["id"], self.other.id)
        self.assertIn("Initial plan", done.data["notes"])
        self.assertIn("Reached by phone", done.data["notes"])

        future = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "VISIT",
                "due_date": str(church_today_safe() + timedelta(days=3)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(future.status_code, 201, future.data)
        rejected = self.client.post(
            f"{TASKS_URL}{future.data['id']}/complete/",
            {
                "completed_date": str(church_today_safe() + timedelta(days=1)),
            },
            format="json",
        )
        self.assertEqual(rejected.status_code, 400, rejected.data)
        self.assertIn("completed_date", rejected.data)

    def test_update_completion_and_reopen_completed_task(self):
        prospect = self._invite_prospect()
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.client.force_authenticate(self.inviter)
        created = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "PHONE_CALL",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
                "notes": "Initial plan",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        task_id = created.data["id"]
        done = self.client.post(
            f"{TASKS_URL}{task_id}/complete/",
            {
                "completed_date": str(church_today_safe()),
                "completed_by_id": self.inviter.id,
                "remarks": "Reached by phone",
            },
            format="json",
        )
        self.assertEqual(done.status_code, 200, done.data)
        again = self.client.post(f"{TASKS_URL}{task_id}/complete/")
        self.assertEqual(again.status_code, 400, again.data)

        corrected_on = church_today_safe() - timedelta(days=1)
        edited = self.client.post(
            f"{TASKS_URL}{task_id}/update_completion/",
            {
                "completed_date": str(corrected_on),
                "completed_by_id": self.other.id,
                "notes": "Corrected outcome",
            },
            format="json",
        )
        self.assertEqual(edited.status_code, 200, edited.data)
        self.assertEqual(edited.data["status"], "COMPLETED")
        self.assertEqual(edited.data["completed_date"], str(corrected_on))
        self.assertEqual(edited.data["completed_by"]["id"], self.other.id)
        self.assertEqual(edited.data["notes"], "Corrected outcome")
        self.assertEqual(edited.data["task_type"], "PHONE_CALL")
        self.assertEqual(
            edited.data["due_date"],
            str(church_today_safe() + timedelta(days=1)),
        )

        reopened = self.client.post(f"{TASKS_URL}{task_id}/reopen/")
        self.assertEqual(reopened.status_code, 200, reopened.data)
        self.assertEqual(reopened.data["status"], "PENDING")
        self.assertIsNone(reopened.data["completed_date"])
        self.assertIsNone(reopened.data["completed_by"])
        self.assertEqual(reopened.data["notes"], "Corrected outcome")
        case.refresh_from_db()
        self.assertEqual(
            case.case_status, VisitorFollowUpCase.CaseStatus.IN_PROGRESS
        )

    def test_delete_open_task_returns_case_to_open(self):
        prospect = self._invite_prospect()
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.client.force_authenticate(self.inviter)
        created = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "PHONE_CALL",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        case.refresh_from_db()
        self.assertEqual(
            case.case_status, VisitorFollowUpCase.CaseStatus.IN_PROGRESS
        )

        deleted = self.client.delete(f"{TASKS_URL}{created.data['id']}/")
        self.assertEqual(deleted.status_code, 204, deleted.data)
        self.assertFalse(
            FollowUpTask.objects.filter(pk=created.data["id"]).exists()
        )
        case.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.OPEN)

    def test_task_create_opens_missing_case_for_orphan_prospect(self):
        """Tasks must open a My Visitors case when none exists yet."""
        prospect = Prospect.objects.create(
            first_name="Orphan",
            last_name="Task",
            invited_by=self.inviter,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        self.assertFalse(
            VisitorFollowUpCase.objects.filter(prospect=prospect).exists()
        )

        self.client.force_authenticate(self.inviter)
        created = self.client.post(
            TASKS_URL,
            {
                "prospect_id": prospect.id,
                "task_type": "PHONE_CALL",
                "due_date": str(church_today_safe() + timedelta(days=1)),
                "status": "PENDING",
                "priority": "MEDIUM",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.IN_PROGRESS)
        self.assertEqual(created.data.get("case"), case.id)

    def test_list_backfills_case_for_prospect_with_orphan_completed_task(self):
        prospect = Prospect.objects.create(
            first_name="Amanda",
            last_name="Orphan",
            invited_by=self.inviter,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        FollowUpTask.objects.create(
            prospect=prospect,
            assigned_to=self.inviter,
            task_type=FollowUpTask.TaskType.PRAYER,
            due_date=church_today_safe(),
            completed_date=church_today_safe(),
            status=FollowUpTask.Status.COMPLETED,
            created_by=self.inviter,
        )
        self.assertFalse(
            VisitorFollowUpCase.objects.filter(prospect=prospect).exists()
        )

        self.client.force_authenticate(self.admin)
        listed = self.client.get(CASES_URL, {"scope": "branch"})
        self.assertEqual(listed.status_code, 200, listed.data)
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.assertIn(case.case_status, OPEN_CASE_STATUSES)
        self.assertIn(case.id, [row["id"] for row in listed.data["results"]])

    def test_mark_low_priority_resume_and_exclude_from_needs_attention(self):
        old = church_today_safe() - timedelta(days=20)
        prospect = self._invite_prospect(
            last_activity_date=old,
            date_first_invited=old,
        )
        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.client.force_authenticate(self.inviter)

        needs = self.client.get(
            CASES_URL, {"needs_attention": "1", "scope": "mine"}
        )
        self.assertIn(case.id, [row["id"] for row in needs.data["results"]])

        paused = self.client.post(
            f"{CASES_URL}{case.id}/mark_low_priority/",
            {"reason": "Asked for space"},
            format="json",
        )
        self.assertEqual(paused.status_code, 200, paused.data)
        self.assertEqual(paused.data["case_status"], "NO_ACTION")
        self.assertEqual(paused.data["remarks"], "Asked for space")
        self.assertFalse(paused.data["needs_attention"])

        needs = self.client.get(
            CASES_URL, {"needs_attention": "1", "scope": "mine"}
        )
        self.assertNotIn(case.id, [row["id"] for row in needs.data["results"]])

        resumed = self.client.post(f"{CASES_URL}{case.id}/resume/")
        self.assertEqual(resumed.status_code, 200, resumed.data)
        self.assertEqual(resumed.data["case_status"], "OPEN")
        self.assertEqual(resumed.data["remarks"], "")

    def test_quietest_order_puts_active_before_low_priority(self):
        today = church_today_safe()
        older = today - timedelta(days=30)
        mid = today - timedelta(days=10)
        newer = today - timedelta(days=2)

        # Low priority but quieter (older) than active cases — must still sort after them
        low_older = self._invite_prospect(
            first_name="Low",
            last_name="Older",
            last_activity_date=older,
            date_first_invited=older,
        )
        low_newer = self._invite_prospect(
            first_name="Low",
            last_name="Newer",
            last_activity_date=mid,
            date_first_invited=mid,
        )
        active_older = self._invite_prospect(
            first_name="Active",
            last_name="Older",
            last_activity_date=mid,
            date_first_invited=mid,
        )
        active_newer = self._invite_prospect(
            first_name="Active",
            last_name="Newer",
            last_activity_date=newer,
            date_first_invited=newer,
        )

        low_older_case = VisitorFollowUpCase.objects.get(prospect=low_older)
        low_newer_case = VisitorFollowUpCase.objects.get(prospect=low_newer)
        active_older_case = VisitorFollowUpCase.objects.get(prospect=active_older)
        active_newer_case = VisitorFollowUpCase.objects.get(prospect=active_newer)

        self.client.force_authenticate(self.inviter)
        for case in (low_older_case, low_newer_case):
            paused = self.client.post(
                f"{CASES_URL}{case.id}/mark_low_priority/",
                {"reason": "Parked"},
                format="json",
            )
            self.assertEqual(paused.status_code, 200, paused.data)

        response = self.client.get(
            CASES_URL, {"scope": "mine", "order": "quietest"}
        )
        self.assertEqual(response.status_code, 200, response.data)
        ids = [row["id"] for row in response.data["results"]]
        statuses = {
            row["id"]: row["case_status"] for row in response.data["results"]
        }

        expected = [
            active_older_case.id,
            active_newer_case.id,
            low_older_case.id,
            low_newer_case.id,
        ]
        self.assertEqual(
            [i for i in ids if i in expected],
            expected,
        )
        for case_id in (active_older_case.id, active_newer_case.id):
            self.assertNotEqual(statuses[case_id], "NO_ACTION")
        for case_id in (low_older_case.id, low_newer_case.id):
            self.assertEqual(statuses[case_id], "NO_ACTION")

        recent = self.client.get(
            CASES_URL, {"scope": "mine", "order": "recent"}
        )
        self.assertEqual(recent.status_code, 200, recent.data)
        recent_ids = [row["id"] for row in recent.data["results"]]
        self.assertEqual(
            [i for i in recent_ids if i in expected],
            [
                active_newer_case.id,
                active_older_case.id,
                low_newer_case.id,
                low_older_case.id,
            ],
        )

    def test_list_ordering_by_name(self):
        zebra = self._invite_prospect(first_name="Zed", last_name="Zebra")
        alpha = self._invite_prospect(first_name="Ann", last_name="Alpha")
        zebra_case = VisitorFollowUpCase.objects.get(prospect=zebra)
        alpha_case = VisitorFollowUpCase.objects.get(prospect=alpha)

        self.client.force_authenticate(self.inviter)
        response = self.client.get(
            CASES_URL,
            {
                "scope": "mine",
                "ordering": "prospect__last_name,prospect__first_name",
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        ids = [row["id"] for row in response.data["results"]]
        self.assertLess(ids.index(alpha_case.id), ids.index(zebra_case.id))

    def test_list_and_summary_respect_branch_filter(self):
        other_branch = Branch.objects.create(
            name="Other VFU",
            code="OT-VFU",
            is_active=True,
        )
        other_inviter = Person.objects.create_user(
            username="other_branch_inviter_vfu",
            password="pass12345",
            first_name="Ora",
            last_name="Other",
            role="MEMBER",
            status="ACTIVE",
            water_baptism_date=date(2020, 1, 1),
            branch=other_branch,
        )
        local = self._invite_prospect(first_name="Local", last_name="Visitor")
        foreign = Prospect.objects.create(
            first_name="Foreign",
            last_name="Visitor",
            invited_by=other_inviter,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        ensure_visitor_follow_up_case(foreign)
        local_case = VisitorFollowUpCase.objects.get(prospect=local)
        foreign_case = VisitorFollowUpCase.objects.get(prospect=foreign)

        self.client.force_authenticate(self.admin)
        listed = self.client.get(
            CASES_URL,
            {"scope": "branch", "branch": self.branch.id},
        )
        self.assertEqual(listed.status_code, 200, listed.data)
        ids = [row["id"] for row in listed.data["results"]]
        self.assertIn(local_case.id, ids)
        self.assertNotIn(foreign_case.id, ids)

        summary = self.client.get(
            f"{CASES_URL}summary/",
            {"scope": "branch", "branch": self.branch.id},
        )
        self.assertEqual(summary.status_code, 200, summary.data)
        self.assertEqual(summary.data["open_caseload"], listed.data["count"])

        all_branches = self.client.get(CASES_URL, {"scope": "branch"})
        self.assertEqual(all_branches.status_code, 200, all_branches.data)
        all_ids = [row["id"] for row in all_branches.data["results"]]
        self.assertIn(local_case.id, all_ids)
        self.assertIn(foreign_case.id, all_ids)

    def test_mark_deceased_closes_case_and_updates_person(self):
        from apps.evangelism.services import mark_prospect_attended
        from apps.people.models import PersonStatusChange

        prospect = self._invite_prospect()
        mark_prospect_attended(prospect, activity_date=church_today_safe())
        prospect.refresh_from_db()
        person = prospect.person
        self.assertIsNotNone(person)
        self.assertNotEqual(person.status, "DECEASED")

        case = VisitorFollowUpCase.objects.get(prospect=prospect)
        self.client.force_authenticate(self.inviter)
        response = self.client.post(f"{CASES_URL}{case.id}/mark_deceased/")
        self.assertEqual(response.status_code, 200, response.data)
        case.refresh_from_db()
        person.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)
        self.assertEqual(
            case.closed_reason, VisitorFollowUpCase.ClosedReason.DECEASED
        )
        self.assertEqual(person.status, "DECEASED")
        self.assertTrue(
            PersonStatusChange.objects.filter(
                person=person, to_status="DECEASED"
            ).exists()
        )

        # Ensure must not reopen deceased cases
        ensure_visitor_follow_up_case(prospect)
        case.refresh_from_db()
        self.assertEqual(case.case_status, VisitorFollowUpCase.CaseStatus.CLOSED)


class VisitorFollowUpCoordinatorCompleteTests(APITestCase):
    def setUp(self):
        ModuleSetting.objects.update_or_create(
            module="EVANGELISM",
            defaults={"is_enabled": True},
        )
        self.branch = Branch.objects.create(
            name="HQ Coord VFU",
            code="HQ-CVFU",
            is_headquarters=True,
            is_active=True,
        )
        baptism = date(2020, 1, 1)
        self.inviter = self._member("inviter_cvfu", "Ivy", "Inviter", baptism)
        self.other = self._member("other_cvfu", "Other", "Member", baptism)
        self.cluster_coord = self._member("ccoord_cvfu", "Cora", "Cluster", baptism)
        self.cluster_assistant = self._member(
            "cassist_cvfu", "Ann", "Assistant", baptism
        )
        self.cluster_senior = self._member("csenior_cvfu", "Sam", "Senior", baptism)
        self.group_coord = self._member("gcoord_cvfu", "Gus", "Group", baptism)

        self.cluster = Cluster.objects.create(
            name="Coord Cluster",
            code="CVFU-A",
            branch=self.branch,
            coordinator=self.cluster_coord,
            is_active=True,
        )
        self.other_cluster = Cluster.objects.create(
            name="Other Cluster",
            code="CVFU-B",
            branch=self.branch,
            is_active=True,
        )
        ModuleCoordinator.objects.create(
            person=self.cluster_assistant,
            module=ModuleCoordinator.ModuleType.CLUSTER,
            level=ModuleCoordinator.CoordinatorLevel.ASSISTANT_COORDINATOR,
            resource_id=self.cluster.id,
            resource_type="Cluster",
        )
        ModuleCoordinator.objects.create(
            person=self.cluster_senior,
            module=ModuleCoordinator.ModuleType.CLUSTER,
            level=ModuleCoordinator.CoordinatorLevel.SENIOR_COORDINATOR,
        )
        self.group = EvangelismGroup.objects.create(
            name="Coord Group",
            coordinator=self.group_coord,
            cluster=self.cluster,
            branch=self.branch,
            approval_status=EvangelismGroup.ApprovalStatus.APPROVED,
            is_active=True,
        )
        ModuleCoordinator.objects.create(
            person=self.group_coord,
            module=ModuleCoordinator.ModuleType.EVANGELISM,
            level=ModuleCoordinator.CoordinatorLevel.COORDINATOR,
            resource_id=self.group.id,
            resource_type="EvangelismGroup",
        )

    def _member(self, username, first_name, last_name, baptism):
        return Person.objects.create_user(
            username=username,
            password="pass12345",
            first_name=first_name,
            last_name=last_name,
            role="MEMBER",
            status="ACTIVE",
            water_baptism_date=baptism,
            branch=self.branch,
        )

    def _prospect_with_task(self, **kwargs):
        defaults = dict(
            first_name="Pat",
            last_name="Prospect",
            invited_by=self.inviter,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=church_today_safe(),
            last_activity_date=church_today_safe(),
        )
        defaults.update(kwargs)
        prospect = Prospect.objects.create(**defaults)
        case = ensure_visitor_follow_up_case(prospect)
        task = FollowUpTask.objects.create(
            prospect=prospect,
            case=case,
            assigned_to=self.inviter,
            task_type=FollowUpTask.TaskType.PHONE_CALL,
            due_date=church_today_safe() + timedelta(days=1),
            status=FollowUpTask.Status.PENDING,
            created_by=self.inviter,
        )
        return prospect, case, task

    def _complete_as(self, user, task):
        self.client.force_authenticate(user)
        return self.client.post(f"{TASKS_URL}{task.id}/complete/")

    def test_cluster_coordinator_can_complete_cluster_visitor_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        done = self._complete_as(self.cluster_coord, task)
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")
        self.assertEqual(done.data["completed_by"]["id"], self.cluster_coord.id)

    def test_cluster_coordinator_cannot_complete_other_cluster_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.other_cluster)
        denied = self._complete_as(self.cluster_coord, task)
        self.assertEqual(denied.status_code, 404, denied.data)

    def test_cluster_assistant_can_complete_assigned_cluster_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        done = self._complete_as(self.cluster_assistant, task)
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")

    def test_cluster_senior_can_complete_branch_visitor_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.other_cluster)
        done = self._complete_as(self.cluster_senior, task)
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")

    def test_evangelism_group_coordinator_can_complete_group_visitor_task(self):
        _, _, task = self._prospect_with_task(evangelism_group=self.group)
        done = self._complete_as(self.group_coord, task)
        self.assertEqual(done.status_code, 200, done.data)
        self.assertEqual(done.data["status"], "COMPLETED")

    def test_unrelated_member_cannot_complete_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        denied = self._complete_as(self.other, task)
        self.assertEqual(denied.status_code, 404, denied.data)

    def test_cluster_coordinator_can_edit_and_reopen_cluster_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        done = self._complete_as(self.inviter, task)
        self.assertEqual(done.status_code, 200, done.data)

        self.client.force_authenticate(self.cluster_coord)
        edited = self.client.post(
            f"{TASKS_URL}{task.id}/update_completion/",
            {
                "completed_date": str(church_today_safe()),
                "completed_by_id": self.cluster_coord.id,
                "notes": "Coordinator correction",
            },
            format="json",
        )
        self.assertEqual(edited.status_code, 200, edited.data)
        self.assertEqual(edited.data["completed_by"]["id"], self.cluster_coord.id)

        reopened = self.client.post(f"{TASKS_URL}{task.id}/reopen/")
        self.assertEqual(reopened.status_code, 200, reopened.data)
        self.assertEqual(reopened.data["status"], "PENDING")

    def test_unrelated_member_cannot_edit_or_reopen_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        done = self._complete_as(self.inviter, task)
        self.assertEqual(done.status_code, 200, done.data)

        self.client.force_authenticate(self.other)
        edited = self.client.post(
            f"{TASKS_URL}{task.id}/update_completion/",
            {
                "completed_date": str(church_today_safe()),
                "completed_by_id": self.other.id,
            },
            format="json",
        )
        self.assertEqual(edited.status_code, 404, edited.data)
        reopened = self.client.post(f"{TASKS_URL}{task.id}/reopen/")
        self.assertEqual(reopened.status_code, 404, reopened.data)
        deleted = self.client.delete(f"{TASKS_URL}{task.id}/")
        self.assertEqual(deleted.status_code, 404, deleted.data)

    def test_cluster_coordinator_can_delete_cluster_task(self):
        _, _, task = self._prospect_with_task(inviter_cluster=self.cluster)
        self.client.force_authenticate(self.cluster_coord)
        deleted = self.client.delete(f"{TASKS_URL}{task.id}/")
        self.assertEqual(deleted.status_code, 204, deleted.data)
        self.assertFalse(FollowUpTask.objects.filter(pk=task.id).exists())


def church_today_safe():
    from core.datetime_utils import church_today

    return church_today()
