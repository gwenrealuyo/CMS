from datetime import date, datetime

from django.utils import timezone
from rest_framework.test import APITestCase

from apps.clusters.models import Cluster, ClusterCord, ClusterCordMembership
from apps.evangelism.models import FollowUpTask, Prospect
from apps.people.models import Branch, Person
from core.datetime_utils import church_today


TALLY_URL = "/api/evangelism/weekly-reports/people_tally/"
DETAIL_URL = "/api/evangelism/weekly-reports/people_tally_detail/"
YEARS_URL = "/api/evangelism/weekly-reports/people_tally_years/"


class PeopleTallyAPITests(APITestCase):
    def setUp(self):
        self.year = 2026
        self.branch = Branch.objects.create(
            name="Muntinlupa",
            code="MUNTTALLY",
            is_active=True,
        )
        self.admin = Person.objects.create_user(
            username="tallyadmin",
            password="pass12345",
            first_name="Ada",
            last_name="Admin",
            role="ADMIN",
            status="ACTIVE",
            branch=self.branch,
        )
        self.east = Cluster.objects.create(
            name="East Cluster",
            code="TALLY-EAST",
            branch=self.branch,
            is_active=True,
        )
        self.west = Cluster.objects.create(
            name="West Cluster",
            code="TALLY-WEST",
            branch=self.branch,
            is_active=True,
        )
        self.client.force_authenticate(self.admin)

    def _aware(self, year, month, day=10):
        return timezone.make_aware(datetime(year, month, day, 12, 0, 0))

    def _person(self, username, role="MEMBER", **kwargs):
        person = Person.objects.create_user(
            username=username,
            password="pass12345",
            first_name=kwargs.get("first_name", username.title()),
            last_name=kwargs.get("last_name", "Test"),
            role=role,
            status=kwargs.get("status", "ACTIVE" if role != "VISITOR" else "ONGOING"),
            branch=self.branch,
        )
        return person

    def _row_for_month(self, rows, month):
        matches = [row for row in rows if row.get("month") == month]
        self.assertEqual(len(matches), 1, rows)
        return matches[0]

    def _row_for_kind(self, rows, row_kind, cluster_id=None, cord_id=None):
        matches = [
            row
            for row in rows
            if row.get("row_kind") == row_kind
            and (cluster_id is None or row.get("cluster_id") == cluster_id)
            and (cord_id is None or row.get("cord_id") == cord_id)
        ]
        self.assertEqual(len(matches), 1, rows)
        return matches[0]

    def test_default_group_by_returns_twelve_month_rows_and_total(self):
        response = self.client.get(TALLY_URL, {"year": self.year, "branch": self.branch.id})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(len(response.data), 13)
        month_rows = [row for row in response.data if row.get("row_kind") != "total"]
        total = self._row_for_kind(response.data, "total")
        self.assertEqual([row["month"] for row in month_rows], list(range(1, 13)))
        self.assertTrue(all(row.get("row_kind") in (None, "") for row in month_rows))
        self.assertIsNone(total.get("month"))
        self.assertEqual(total["year"], self.year)

    def test_month_mode_total_is_year_union_not_sum(self):
        """Same visitor invited in Jan and attended in Mar counts once in Unique HC Total."""
        person = self._person("monthtotal", role="VISITOR", first_name="Union")
        person.date_first_invited = date(self.year, 1, 8)
        person.date_first_attended = date(self.year, 3, 15)
        person.save(update_fields=["date_first_invited", "date_first_attended"])

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        january = self._row_for_month(response.data, 1)
        march = self._row_for_month(response.data, 3)
        total = self._row_for_kind(response.data, "total")

        self.assertEqual(january["invited_count"], 1)
        self.assertEqual(january["unique_hc_count"], 1)
        self.assertEqual(march["attended_count"], 1)
        self.assertEqual(march["unique_hc_count"], 1)
        self.assertEqual(total["invited_count"], 1)
        self.assertEqual(total["attended_count"], 1)
        # Not Jan Unique HC (1) + Mar Unique HC (1).
        self.assertEqual(total["unique_hc_count"], 1)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "months": "1,2,3,4,5,6,7,8,9,10,11,12",
                "metric": "unique_hc",
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["count"], 1)
        self.assertEqual(detail.data["results"][0]["id"], person.id)

    def test_cluster_mode_requires_branch(self):
        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "group_by": "cluster"},
        )
        self.assertEqual(response.status_code, 400, response.data)

    def test_cluster_mode_lists_clusters_and_unions_unique_hc(self):
        anna = self._person("tallyanna", role="MEMBER", first_name="Anna")
        anna.water_baptism_date = date(self.year, 1, 12)
        anna.spirit_baptism_date = date(self.year, 2, 8)
        anna.save(update_fields=["water_baptism_date", "spirit_baptism_date"])
        self.east.members.add(anna)

        ben = self._person("tallyben", role="MEMBER", first_name="Ben")
        ben.water_baptism_date = date(self.year, 1, 20)
        ben.save(update_fields=["water_baptism_date"])
        self.west.members.add(ben)

        dual = self._person("tallydual", role="MEMBER", first_name="Dee")
        dual.water_baptism_date = date(self.year, 1, 28)
        dual.save(update_fields=["water_baptism_date"])
        self.east.members.add(dual)
        self.west.members.add(dual)

        invited = self._person("tallyinvite", role="VISITOR", first_name="Ivy")
        invited.date_first_invited = date(self.year, 3, 10)
        invited.date_first_attended = None
        invited.save(update_fields=["date_first_invited", "date_first_attended"])

        response = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "1,2,3",
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        east_row = self._row_for_kind(response.data, "cluster", self.east.id)
        west_row = self._row_for_kind(response.data, "cluster", self.west.id)
        unassigned = self._row_for_kind(response.data, "unassigned")
        total = self._row_for_kind(response.data, "total")

        self.assertEqual(east_row["baptized_count"], 2)
        self.assertEqual(east_row["received_hg_count"], 1)
        self.assertEqual(east_row["unique_hc_count"], 2)
        self.assertEqual(west_row["baptized_count"], 2)
        self.assertEqual(west_row["unique_hc_count"], 2)
        self.assertEqual(unassigned["invited_count"], 1)
        self.assertEqual(unassigned["unique_hc_count"], 1)
        self.assertEqual(total["baptized_count"], 3)
        self.assertEqual(total["received_hg_count"], 1)
        self.assertEqual(total["invited_count"], 1)
        self.assertEqual(total["unique_hc_count"], 4)
        self.assertGreater(
            east_row["unique_hc_count"]
            + west_row["unique_hc_count"]
            + unassigned["unique_hc_count"],
            total["unique_hc_count"],
        )

    def test_cluster_mode_q1_unique_hc_is_not_sum_of_months(self):
        member = self._person("tallyspan", role="MEMBER", first_name="Sam")
        member.water_baptism_date = date(self.year, 1, 5)
        member.spirit_baptism_date = date(self.year, 2, 14)
        member.save(update_fields=["water_baptism_date", "spirit_baptism_date"])
        self.east.members.add(member)

        month_response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id, "cluster": self.east.id},
        )
        self.assertEqual(month_response.status_code, 200, month_response.data)
        january = self._row_for_month(month_response.data, 1)
        february = self._row_for_month(month_response.data, 2)
        self.assertEqual(january["unique_hc_count"], 1)
        self.assertEqual(february["unique_hc_count"], 1)

        q1 = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "1,2,3",
            },
        )
        self.assertEqual(q1.status_code, 200, q1.data)
        east_row = self._row_for_kind(q1.data, "cluster", self.east.id)
        self.assertEqual(east_row["baptized_count"], 1)
        self.assertEqual(east_row["received_hg_count"], 1)
        self.assertEqual(east_row["unique_hc_count"], 1)
        self.assertNotEqual(
            east_row["unique_hc_count"],
            january["unique_hc_count"] + february["unique_hc_count"],
        )

        january_only = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "1",
            },
        )
        self.assertEqual(january_only.status_code, 200, january_only.data)
        east_jan = self._row_for_kind(january_only.data, "cluster", self.east.id)
        self.assertEqual(east_jan["baptized_count"], 1)
        self.assertEqual(east_jan["received_hg_count"], 0)
        self.assertEqual(east_jan["unique_hc_count"], 1)

    def test_cluster_mode_week_number_filters_to_iso_weeks(self):
        # 2026-01-05 is ISO week 2; 2026-01-20 is ISO week 4.
        early = self._person("tallyweekearly", role="MEMBER", first_name="Early")
        early.water_baptism_date = date(self.year, 1, 5)
        early.save(update_fields=["water_baptism_date"])
        self.east.members.add(early)

        late = self._person("tallyweeklate", role="MEMBER", first_name="Late")
        late.water_baptism_date = date(self.year, 1, 20)
        late.save(update_fields=["water_baptism_date"])
        self.east.members.add(late)

        week_two = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "1",
                "week_number": "2",
            },
        )
        self.assertEqual(week_two.status_code, 200, week_two.data)
        east_week = self._row_for_kind(week_two.data, "cluster", self.east.id)
        self.assertEqual(east_week["baptized_count"], 1)
        self.assertEqual(east_week["unique_hc_count"], 1)

        january = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "1",
            },
        )
        self.assertEqual(january.status_code, 200, january.data)
        east_month = self._row_for_kind(january.data, "cluster", self.east.id)
        self.assertEqual(east_month["baptized_count"], 2)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "months": "1",
                "week_number": "2",
                "metric": "baptized",
                "cluster": self.east.id,
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        names = [row["first_name"] for row in detail.data["results"]]
        self.assertEqual(names, ["Early"])

    def test_detail_accepts_months_and_unassigned_cluster(self):
        invited = self._person("tallyunass", role="VISITOR", first_name="Una")
        invited.date_first_invited = date(self.year, 4, 10)
        invited.date_first_attended = None
        invited.save(update_fields=["date_first_invited", "date_first_attended"])

        clustered = self._person("tallyclus", role="MEMBER", first_name="Cal")
        clustered.water_baptism_date = date(self.year, 4, 18)
        clustered.save(update_fields=["water_baptism_date"])
        self.east.members.add(clustered)

        unassigned_detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "months": "4,5,6",
                "metric": "unique_hc",
                "cluster": "unassigned",
            },
        )
        self.assertEqual(unassigned_detail.status_code, 200, unassigned_detail.data)
        names = {row["first_name"] for row in unassigned_detail.data["results"]}
        self.assertIn("Una", names)
        self.assertNotIn("Cal", names)

        month_alias = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 4,
                "metric": "baptized",
                "cluster": self.east.id,
            },
        )
        self.assertEqual(month_alias.status_code, 200, month_alias.data)
        self.assertEqual(month_alias.data["count"], 1)
        self.assertEqual(month_alias.data["results"][0]["first_name"], "Cal")

    def test_people_tally_years_include_current_year_when_only_older_milestones_exist(self):
        member = self._person("tallyoldbaptism", role="MEMBER", first_name="Old")
        member.water_baptism_date = date(1986, 6, 1)
        member.save(update_fields=["water_baptism_date"])

        response = self.client.get(YEARS_URL, {"branch": self.branch.id})
        self.assertEqual(response.status_code, 200, response.data)
        current_year = church_today().year
        self.assertIn(1986, response.data["years"])
        self.assertIn(current_year, response.data["years"])
        self.assertEqual(response.data["years"], sorted(response.data["years"], reverse=True))
        self.assertEqual(response.data["default_year"], current_year)

    def test_detail_includes_cluster_codes_and_cord_name(self):
        member = self._person("tallycord", role="MEMBER", first_name="Cordy")
        member.water_baptism_date = date(self.year, 5, 10)
        member.role = "MEMBER"
        member.save(update_fields=["water_baptism_date", "role"])
        self.east.members.add(member)

        cord = ClusterCord.objects.create(
            cluster=self.east,
            name="Cord Alpha",
            sub_coordinator=member,
            is_active=True,
        )
        ClusterCordMembership.objects.create(cord=cord, person=member)

        response = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 5,
                "metric": "baptized",
                "cluster": self.east.id,
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["count"], 1)
        row = response.data["results"][0]
        self.assertEqual(row["first_name"], "Cordy")
        self.assertIn("TALLY-EAST", row.get("cluster_codes") or [])
        self.assertEqual(row.get("cord_name"), "Cord Alpha")
        self.assertEqual(row.get("cord_id"), cord.id)

    def test_cord_mode_requires_branch(self):
        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "group_by": "cord"},
        )
        self.assertEqual(response.status_code, 400, response.data)

    def test_cord_mode_lists_cords_uncorded_and_total(self):
        corded = self._person("tally5x5", role="MEMBER", first_name="Corded")
        corded.water_baptism_date = date(self.year, 3, 8)
        corded.save(update_fields=["water_baptism_date"])
        self.east.members.add(corded)

        loose = self._person("tallyloose", role="MEMBER", first_name="Loose")
        loose.water_baptism_date = date(self.year, 3, 15)
        loose.save(update_fields=["water_baptism_date"])
        self.east.members.add(loose)

        cord = ClusterCord.objects.create(
            cluster=self.east,
            name="Gamma 5x5",
            sub_coordinator=corded,
            is_active=True,
        )
        ClusterCordMembership.objects.create(cord=cord, person=corded)

        response = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cord",
                "months": "3",
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        cord_row = self._row_for_kind(response.data, "cord", cord_id=cord.id)
        uncorded = self._row_for_kind(response.data, "uncorded")
        total = self._row_for_kind(response.data, "total")

        self.assertEqual(cord_row["cord_name"], "Gamma 5x5")
        self.assertEqual(cord_row["cluster_code"], "TALLY-EAST")
        self.assertEqual(cord_row["baptized_count"], 1)
        self.assertEqual(uncorded["baptized_count"], 1)
        self.assertEqual(total["baptized_count"], 2)

    def test_cord_mode_detail_filters_by_cord_and_uncorded(self):
        corded = self._person("tallycordfilt", role="MEMBER", first_name="InCord")
        corded.water_baptism_date = date(self.year, 6, 4)
        corded.save(update_fields=["water_baptism_date"])
        self.east.members.add(corded)

        loose = self._person("tallyuncordfilt", role="MEMBER", first_name="NoCord")
        loose.water_baptism_date = date(self.year, 6, 12)
        loose.save(update_fields=["water_baptism_date"])
        self.east.members.add(loose)

        cord = ClusterCord.objects.create(
            cluster=self.east,
            name="Delta 5x5",
            sub_coordinator=corded,
            is_active=True,
        )
        ClusterCordMembership.objects.create(cord=cord, person=corded)

        cord_detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "months": "6",
                "metric": "baptized",
                "cord": cord.id,
            },
        )
        self.assertEqual(cord_detail.status_code, 200, cord_detail.data)
        self.assertEqual(cord_detail.data["count"], 1)
        self.assertEqual(cord_detail.data["results"][0]["first_name"], "InCord")

        uncorded_detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "months": "6",
                "metric": "baptized",
                "cord": "uncorded",
            },
        )
        self.assertEqual(uncorded_detail.status_code, 200, uncorded_detail.data)
        self.assertEqual(uncorded_detail.data["count"], 1)
        self.assertEqual(uncorded_detail.data["results"][0]["first_name"], "NoCord")

    def test_ncc_counts_by_lessons_started_at(self):
        starter = self._person("tallynccstart", role="MEMBER", first_name="Starter")
        starter.lessons_started_at = date(self.year, 9, 12)
        starter.save(update_fields=["lessons_started_at"])
        self.east.members.add(starter)

        unfinished = self._person(
            "tallynccunfinished", role="MEMBER", first_name="Unfinished"
        )
        unfinished.lessons_finished_at = date(self.year, 9, 20)
        unfinished.has_finished_lessons = True
        unfinished.save(
            update_fields=["lessons_finished_at", "has_finished_lessons"]
        )
        self.east.members.add(unfinished)

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        september = self._row_for_month(response.data, 9)
        self.assertEqual(september["students_count"], 1)
        self.assertEqual(september["unique_hc_count"], 1)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 9,
                "metric": "students",
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["count"], 1)
        row = detail.data["results"][0]
        self.assertEqual(row["first_name"], "Starter")
        self.assertEqual(row["lessons_started_at"], "2026-09-12")
        self.assertEqual(row["event_date"], "2026-09-12")

    def test_invited_and_attended_same_month_count_independently(self):
        novelina = self._person("tallynovelina", role="VISITOR", first_name="Novelina")
        novelina.date_first_invited = date(self.year, 10, 11)
        novelina.date_first_attended = date(self.year, 10, 11)
        novelina.save(update_fields=["date_first_invited", "date_first_attended"])

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        october = self._row_for_month(response.data, 10)
        self.assertEqual(october["invited_count"], 1)
        self.assertEqual(october["attended_count"], 1)
        self.assertEqual(october["unique_hc_count"], 1)

        invited_detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 10,
                "metric": "invited",
            },
        )
        self.assertEqual(invited_detail.status_code, 200, invited_detail.data)
        self.assertEqual(invited_detail.data["count"], 1)
        self.assertEqual(invited_detail.data["results"][0]["first_name"], "Novelina")

    def test_unlinked_prospect_counts_in_invited_only(self):
        inviter = self._person("tallyinviter", role="MEMBER", first_name="Inviter")
        prospect = Prospect.objects.create(
            first_name="Una",
            last_name="Linked",
            invited_by=inviter,
            inviter_cluster=self.east,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=date(self.year, 7, 5),
            is_dropped_off=False,
        )

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        july = self._row_for_month(response.data, 7)
        self.assertEqual(july["invited_count"], 1)
        self.assertEqual(july["attended_count"], 0)
        # Unique HC is Person-profile based; unlinked prospects are Invited-only.
        self.assertEqual(july["unique_hc_count"], 0)

        cluster_mode = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "7",
            },
        )
        self.assertEqual(cluster_mode.status_code, 200, cluster_mode.data)
        east_row = self._row_for_kind(cluster_mode.data, "cluster", self.east.id)
        self.assertEqual(east_row["invited_count"], 1)
        self.assertEqual(east_row["unique_hc_count"], 0)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 7,
                "metric": "invited",
                "cluster": self.east.id,
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["count"], 1)
        row = detail.data["results"][0]
        self.assertEqual(row["entity_type"], "prospect")
        self.assertEqual(row["id"], prospect.id)
        self.assertEqual(row["first_name"], "Una")

    def _completed_follow_up_task(self, prospect, *, completed_date, status=None):
        return FollowUpTask.objects.create(
            prospect=prospect,
            assigned_to=self.admin,
            task_type=FollowUpTask.TaskType.PHONE_CALL,
            due_date=completed_date,
            completed_date=completed_date,
            status=status or FollowUpTask.Status.COMPLETED,
            created_by=self.admin,
        )

    def test_followed_up_counts_distinct_visitor_once(self):
        inviter = self._person("fu_inviter", role="MEMBER", first_name="Inviter")
        visitor = self._person("fu_visitor", role="VISITOR", first_name="Followed")
        self.east.members.add(visitor)
        prospect = Prospect.objects.create(
            first_name="Followed",
            last_name="Visitor",
            invited_by=inviter,
            inviter_cluster=self.east,
            person=visitor,
            pipeline_stage=Prospect.PipelineStage.ATTENDED,
            date_first_invited=date(self.year, 4, 1),
            is_dropped_off=False,
        )
        self._completed_follow_up_task(prospect, completed_date=date(self.year, 4, 10))
        self._completed_follow_up_task(prospect, completed_date=date(self.year, 4, 20))
        # Outside window / non-completed should not add extra visitors.
        self._completed_follow_up_task(prospect, completed_date=date(self.year, 5, 2))
        self._completed_follow_up_task(
            prospect,
            completed_date=date(self.year, 4, 15),
            status=FollowUpTask.Status.PENDING,
        )
        cancelled = self._completed_follow_up_task(
            prospect,
            completed_date=date(self.year, 4, 16),
            status=FollowUpTask.Status.CANCELLED,
        )
        cancelled.completed_date = date(self.year, 4, 16)
        cancelled.save(update_fields=["completed_date"])

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        april = self._row_for_month(response.data, 4)
        self.assertEqual(april["followed_up_count"], 1)
        # Followed up alone does not contribute to Unique HC.
        self.assertEqual(april["unique_hc_count"], 0)
        may = self._row_for_month(response.data, 5)
        self.assertEqual(may["followed_up_count"], 1)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 4,
                "metric": "followed_up",
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["count"], 1)
        row = detail.data["results"][0]
        self.assertEqual(row["entity_type"], "person")
        self.assertEqual(row["id"], visitor.id)
        self.assertEqual(row["event_date"], "2026-04-20")

    def test_followed_up_unlinked_prospect_and_cluster_placement(self):
        inviter = self._person("fu_unlinked_inviter", role="MEMBER")
        prospect = Prospect.objects.create(
            first_name="Unlinked",
            last_name="Followed",
            invited_by=inviter,
            inviter_cluster=self.west,
            pipeline_stage=Prospect.PipelineStage.INVITED,
            date_first_invited=date(self.year, 6, 3),
            is_dropped_off=False,
        )
        self._completed_follow_up_task(prospect, completed_date=date(self.year, 6, 12))

        response = self.client.get(
            TALLY_URL,
            {"year": self.year, "branch": self.branch.id},
        )
        self.assertEqual(response.status_code, 200, response.data)
        june = self._row_for_month(response.data, 6)
        self.assertEqual(june["followed_up_count"], 1)
        self.assertEqual(june["unique_hc_count"], 0)

        cluster_mode = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cluster",
                "months": "6",
            },
        )
        self.assertEqual(cluster_mode.status_code, 200, cluster_mode.data)
        west_row = self._row_for_kind(cluster_mode.data, "cluster", self.west.id)
        east_row = self._row_for_kind(cluster_mode.data, "cluster", self.east.id)
        self.assertEqual(west_row["followed_up_count"], 1)
        self.assertEqual(east_row["followed_up_count"], 0)

        cord_mode = self.client.get(
            TALLY_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "group_by": "cord",
                "months": "6",
            },
        )
        self.assertEqual(cord_mode.status_code, 200, cord_mode.data)
        uncorded = self._row_for_kind(cord_mode.data, "uncorded")
        self.assertEqual(uncorded["followed_up_count"], 1)

        detail = self.client.get(
            DETAIL_URL,
            {
                "year": self.year,
                "branch": self.branch.id,
                "month": 6,
                "metric": "followed_up",
                "cluster": self.west.id,
            },
        )
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["count"], 1)
        row = detail.data["results"][0]
        self.assertEqual(row["entity_type"], "prospect")
        self.assertEqual(row["id"], prospect.id)
        self.assertEqual(row["event_date"], "2026-06-12")
