import { faqCategories, type FaqItem } from "@/src/data/faqContent";

export type HelpAudience = "all" | "admin";

export type HelpBlock =
  | { type: "paragraph"; text: string }
  | { type: "steps"; items: string[] }
  | { type: "bullets"; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "callout"; text: string };

export type HelpSection = {
  id: string;
  title: string;
  blocks: HelpBlock[];
  relatedFaqIds?: string[];
  appHref?: string;
  appLabel?: string;
};

export type HelpArticle = {
  slug: string;
  title: string;
  summary: string;
  audience: HelpAudience;
  appHref?: string;
  appLabel?: string;
  sections: HelpSection[];
};

const faqById = new Map<string, FaqItem>(
  faqCategories.flatMap((category) =>
    category.items.map((item) => [item.id, item] as const)
  )
);

export function getFaqItemById(id: string): FaqItem | undefined {
  return faqById.get(id);
}

export function getVisibleHelpArticles(isAdmin: boolean): HelpArticle[] {
  return helpArticles.filter(
    (article) =>
      article.audience === "all" || (isAdmin && article.audience === "admin")
  );
}

export function findHelpArticle(
  slug: string | null | undefined,
  isAdmin: boolean
): HelpArticle | undefined {
  if (!slug) return undefined;
  return getVisibleHelpArticles(isAdmin).find((article) => article.slug === slug);
}

function blockSearchText(block: HelpBlock): string {
  switch (block.type) {
    case "paragraph":
    case "callout":
      return block.text;
    case "steps":
    case "bullets":
      return block.items.join(" ");
    case "table":
      return [...block.headers, ...block.rows.flat()].join(" ");
  }
}

export function articleMatchesQuery(article: HelpArticle, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    article.title,
    article.summary,
    ...article.sections.flatMap((section) => [
      section.title,
      ...section.blocks.map(blockSearchText),
    ]),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/** In-app user guides. Keep wording aligned with docs/USER_GUIDE.md. */
export const helpArticles: HelpArticle[] = [
  {
    slug: "getting-started",
    title: "Getting started",
    summary:
      "Sign in, find your way around the dashboard, search, quick actions, and notifications.",
    audience: "all",
    appHref: "/dashboard",
    appLabel: "Open Dashboard",
    sections: [
      {
        id: "welcome",
        title: "Welcome",
        blocks: [
          {
            type: "paragraph",
            text: "The Lighthouse helps your church shepherd people from first visit through discipleship. You can manage people and families, track clusters, run evangelism and formation programs, schedule events, and more.",
          },
          {
            type: "paragraph",
            text: "What you see depends on your role and any module assignments an administrator has given you. If a menu item is missing, you may not have access to that area, or the module may be turned off.",
          },
        ],
        relatedFaqIds: ["module-missing", "roles-vs-assignments"],
      },
      {
        id: "sign-in",
        title: "Sign in",
        blocks: [
          {
            type: "steps",
            items: [
              "Open The Lighthouse in your browser and go to the Login page.",
              "Enter your username and password.",
              "Click Sign in.",
            ],
          },
          {
            type: "paragraph",
            text: "If this is your first login with a temporary password, you will be asked to change your password before continuing.",
          },
          {
            type: "paragraph",
            text: "If you forgot your password, click Forgot password on the login page and follow the instructions to contact an administrator. An admin can reset your password from your profile or from Admin Settings → Password Resets.",
          },
        ],
        relatedFaqIds: ["how-sign-in", "forgot-password", "visitors-login"],
      },
      {
        id: "main-screen",
        title: "The main screen",
        blocks: [
          {
            type: "paragraph",
            text: "After login you land on the Dashboard. The dashboard shows key numbers for your church, such as active members, visitors, baptisms, cluster attendance, NCC progress, upcoming events, and recent activity. Cards respect your branch and access level.",
          },
          {
            type: "table",
            headers: ["Area", "What it does"],
            rows: [
              ["Left sidebar", "Jump to People, Clusters, Evangelism, Lessons, and other modules"],
              ["Top search bar", "Find people, families, clusters, events, and more"],
              ["+ menu", "Quick actions such as Add Visitor, Submit Report, and Create Event"],
              ["Bell icon", "Notifications: overdue reports, follow-ups, and activity"],
              ["Profile menu", "My record, Account settings, and Sign out"],
              ["Need help?", "Open these guides and the FAQ"],
            ],
          },
        ],
        appHref: "/dashboard",
        appLabel: "Open Dashboard",
      },
      {
        id: "search-and-actions",
        title: "Search and quick actions",
        blocks: [
          {
            type: "paragraph",
            text: "The top search bar finds people and families, clusters and events, ministries and evangelism groups, Sunday School classes, and prospects. People results show status plus cluster code, 5x5 Cord name when set, and branch. Click a result to open that record.",
          },
          {
            type: "paragraph",
            text: "Available + menu actions depend on your role. Examples include Add Visitor, Add Person, Submit Cluster Report, Submit Evangelism Report, Submit Sunday BS, Create Event, and Log Lesson Session.",
          },
        ],
        relatedFaqIds: ["search-quick-actions"],
      },
      {
        id: "notifications-and-account",
        title: "Notifications, My record, and account settings",
        blocks: [
          {
            type: "paragraph",
            text: "The bell icon shows alerts such as overdue cluster or evangelism reports, password reset requests for admins, follow-up reminders, and recent activity confirmations.",
          },
          {
            type: "paragraph",
            text: "Non-visitor members can open My record from the profile menu to see their own full profile and Journey timeline. Use Account settings to update your name, email, photo, and password.",
          },
        ],
        relatedFaqIds: ["notifications", "my-record"],
        appHref: "/me",
        appLabel: "Open My record",
      },
    ],
  },
  {
    slug: "people",
    title: "People and families",
    summary:
      "Browse the directory, add or edit people, manage families, and read a person’s Journey.",
    audience: "all",
    appHref: "/people",
    appLabel: "Open People",
    sections: [
      {
        id: "directory",
        title: "Directory",
        blocks: [
          {
            type: "paragraph",
            text: "Use People in the sidebar to browse the church directory. Search and filter by name (including nickname or maiden name), cluster, branch, role, or status. Member statuses are Active, Semi-active, Inactive, Dormant, Fall Away, and Deceased. Visitor statuses are Ongoing, No Response, and Deceased. Choose Cluster from the Filter menu; you can select more than one.",
          },
          {
            type: "bullets",
            items: [
              "Open a profile to see contact details, role, branch, family links, inviter, 5x5 Cord, and the Journey timeline.",
              "Use the Table / Cards toggle to change how the list is displayed.",
              "Journey shows spiritual milestones and activity such as baptism, cluster attendance, lessons, events, and notes.",
            ],
          },
        ],
        relatedFaqIds: ["what-is-journey", "see-only-self"],
        appHref: "/people",
        appLabel: "Open People",
      },
      {
        id: "add-edit-people",
        title: "Add or edit a person",
        blocks: [
          {
            type: "table",
            headers: ["Your access", "What you can do"],
            rows: [
              ["Admin or Pastor", "Add and edit people in your scope"],
              ["Cluster coordinator, assistant, or committee", "Add and edit people in your scope, including members"],
              ["Evangelism coordinator or Bible Sharer", "Add Visitors"],
              ["Member with no coordinator assignment", "Add Visitors only; view self and family"],
            ],
          },
          {
            type: "steps",
            items: [
              "Use + → Add Person, or the Add Person / Add Visitor button on the People page.",
              "Fill in name and other details. Optional fields include nickname and maiden name.",
              "For visitors, choose status Ongoing, No Response, or Deceased. Invited and Attended labels apply only to evangelism prospects.",
              "For members, the Relationships section includes a 5x5 Cord field. Choosing an inviter can prefill cluster and cord.",
              "Save the record. When an admin creates someone who will log in, they set a temporary password and share it securely.",
            ],
          },
          {
            type: "callout",
            text: "Filling Water baptism date on a visitor automatically makes them a Member with status Active. Visitor is hidden from the role list while that date is set. Clearing baptism does not turn a member back into a visitor.",
          },
        ],
        relatedFaqIds: ["who-can-edit", "person-form-5x5-cord"],
        appHref: "/people?action=create",
        appLabel: "Add a person",
      },
      {
        id: "families",
        title: "Families",
        blocks: [
          {
            type: "paragraph",
            text: "Use People → Families to manage households. Admins, Pastors, and Cluster coordinators (including assistants and committee roles in their scope) can create and edit families. Plain Members can view their own family. Coordinators for other modules only, such as Evangelism, cannot create families unless they also have a Cluster coordinator assignment.",
          },
          {
            type: "steps",
            items: [
              "Open People → Families.",
              "Create a family, assign a family leader, and add members.",
              "Link the family to a cluster when needed.",
              "Use the unassigned list to find people who are not yet in a family.",
            ],
          },
        ],
        relatedFaqIds: ["families"],
        appHref: "/people/families",
        appLabel: "Open Families",
      },
    ],
  },
  {
    slug: "clusters",
    title: "Clusters",
    summary:
      "Small groups: cluster details, weekly reports, Tally, Care, 5x5 Cords, compliance, and transfers.",
    audience: "all",
    appHref: "/clusters",
    appLabel: "Open Clusters",
    sections: [
      {
        id: "tabs",
        title: "Tabs",
        blocks: [
          {
            type: "paragraph",
            text: "Clusters are your church’s small groups. Open Clusters in the sidebar. Which tabs you see depends on your access.",
          },
          {
            type: "table",
            headers: ["Tab", "Purpose"],
            rows: [
              ["Clusters", "View and manage cluster details: members, families, 5x5 Cords, coordinator, schedule, and Cluster Care"],
              ["Tally", "Snapshot of member statuses per cluster at the end of the selected months. Click a count to see names when you have access. Click a linked name to open that person’s profile overlay."],
              ["Care", "Cluster Care caseload for members who are semi-active, inactive, dormant, or fall away"],
              ["Reports", "Browse submitted weekly reports"],
              ["Compliance", "Oversight view for senior cluster coordinators and Cluster Committee"],
              ["Transfers", "Requests to move someone between clusters"],
            ],
          },
          {
            type: "paragraph",
            text: "Regular members can browse clusters in their branch in read-only mode. They cannot edit cluster settings or submit reports unless they have a Cluster assignment. Weekly reports stay hidden unless you are a reporter, coordinator, or assistant.",
          },
        ],
        relatedFaqIds: ["cluster-tabs", "cannot-submit"],
        appHref: "/clusters",
        appLabel: "Open Clusters",
      },
      {
        id: "weekly-report",
        title: "Submit a weekly cluster report",
        blocks: [
          {
            type: "steps",
            items: [
              "Go to Clusters, or use Dashboard → Submit Report or + → Submit Cluster Report.",
              "Select your cluster if you manage more than one.",
              "Enter meeting date, gathering type (Physical / Online / Hybrid), and attendance for members and visitors.",
              "Add activities, prayer requests, testimonies, offerings, highlights, and lowlights as needed.",
              "Save the report. Attendance is reflected on each person’s Journey.",
            ],
          },
          {
            type: "paragraph",
            text: "If the cluster cancels a gathering, still file the weekly report. Check Gathering was cancelled and enter a short reason. That week is excused: it does not count as a missed report, and it does not count as a meeting for attendance, offerings, or gathering type. A week with no report at all still counts as missing.",
          },
        ],
        relatedFaqIds: ["submit-report", "cancelled-gathering", "cannot-submit"],
        appHref: "/clusters?action=submit-report",
        appLabel: "Submit a cluster report",
      },
      {
        id: "care",
        title: "Cluster Care",
        blocks: [
          {
            type: "paragraph",
            text: "When a member’s attendance status becomes Semi-active, Inactive, Dormant, or Fall Away, a Cluster Care case opens automatically. Coordinators record details, a recommended action (follow up and monitor, visitation, no action for now, or other), who, when, and remarks. Choosing Other requires a short description. No action for now stays on the list. Active members are marked Recovered. Deceased cases are completed and leave the follow-up queue.",
          },
          {
            type: "steps",
            items: [
              "Open Clusters → Care, or the Cluster Care section on a cluster record.",
              "Use the Open caseload, Needs attention, and No action cards to filter the list.",
              "Click a row to edit the case in the right-side panel, or in a modal on a phone.",
              "On a cluster record, coordinators can tap Change status on a member or visitor, enter a reason when required, and save without opening the full person form.",
            ],
          },
          {
            type: "paragraph",
            text: "Person profiles show care details and action under Status reason, with Edit in Cluster Care when you have access.",
          },
        ],
        relatedFaqIds: ["5x5-cord-care"],
        appHref: "/clusters?tab=care",
        appLabel: "Open Cluster Care",
      },
      {
        id: "cords",
        title: "5x5 Cords",
        blocks: [
          {
            type: "paragraph",
            text: "A 5x5 Cord is a small care group of about five people inside a cluster. Cords help members check on each other so no one drifts alone. Only ACTIVE and SEMIACTIVE cluster members ages 12 and above are required to be in a cord. Visitors, fully inactive people, and children under 12 are not required. Family members do not have to be in the same cord.",
          },
          {
            type: "bullets",
            items: [
              "Cord cards list members by nickname (or first name) plus surname initial, such as “Bing H.”",
              "The cord name row shows the sub-coordinator. The first member chip, marked with a star, is that same person.",
              "Invited visitors may appear on a cord card with a person-plus icon. They are display-only, not cord members.",
              "Unassigned eligible lists ACTIVE and SEMIACTIVE members ages 12 and above who are not yet in a cord. The section is collapsed by default.",
            ],
          },
          {
            type: "paragraph",
            text: "Cluster coordinators for that cluster, Cluster senior coordinators, Pastors, and Admins can create or edit cords. Reporters and regular members can view cords. Each cord has one sub-coordinator, who can submit weekly cluster reports like a cluster reporter unless they already have a higher cluster role. Soft target size is five members; smaller or larger cords are allowed with a size warning.",
          },
          {
            type: "paragraph",
            text: "Follow-up stays on Cluster Care. Cord cards show how many open care cases their members have. Within a cluster, the Care list is grouped by 5x5 Cord, and you can assign follow-up to the cord’s sub-coordinator when helpful.",
          },
        ],
        relatedFaqIds: [
          "what-is-5x5-cord",
          "who-manages-5x5-cords",
          "5x5-unassigned-eligible",
          "5x5-visitor-intended-cord",
          "where-cord-name-shows",
        ],
      },
      {
        id: "transfers-compliance",
        title: "Transfers, Tally, and Compliance",
        blocks: [
          {
            type: "paragraph",
            text: "Use Transfers to request or review moving someone between clusters. Cluster Senior Coordinators, Pastors, Admins, and Cluster Committee Primary / Support review those requests.",
          },
          {
            type: "paragraph",
            text: "Tally shows member status snapshots by cluster. Plain members and reporter-only users see status counts; the people behind a count stay hidden unless they have broader access.",
          },
          {
            type: "paragraph",
            text: "Compliance is for Admin, Pastor, Cluster Senior Coordinators, and Cluster Committee Primary / Support. It shows report submission and excused cancelled weeks.",
          },
        ],
      },
    ],
  },
  {
    slug: "evangelism",
    title: "Evangelism",
    summary:
      "Bible study groups, visitor follow-up, conversion tracking, tally, reports, and Bible Sharers.",
    audience: "all",
    appHref: "/evangelism",
    appLabel: "Open Evangelism",
    sections: [
      {
        id: "tabs",
        title: "Tabs",
        blocks: [
          {
            type: "table",
            headers: ["Tab", "Purpose"],
            rows: [
              ["Groups", "Bible study / evangelism groups: leaders, members, and cluster link"],
              ["My visitors", "Follow up invited or attending visitors until they enroll in Lessons"],
              ["Prospects", "Invited visitors until they attend (senior coordinators and above)"],
              ["Each 1 Reach 1", "Annual conversion goals by cluster"],
              ["Tally", "People tally by cluster or by month, including Followed up and Unique HC"],
              ["Reports", "Evangelism weekly reports"],
              ["Compliance", "Oversight of report submission"],
              ["Bible Sharers", "Who the Bible Sharers are, and which clusters still need a facilitator"],
            ],
          },
          {
            type: "paragraph",
            text: "Members land on My visitors by default. Some tabs appear only for the roles that can use them.",
          },
        ],
        relatedFaqIds: ["evangelism"],
        appHref: "/evangelism",
        appLabel: "Open Evangelism",
      },
      {
        id: "groups",
        title: "Create or update a group",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Evangelism → Groups.",
              "Create a group or open an existing group you manage.",
              "Add leaders, members, meeting details, and a cluster link when the group belongs to a cluster.",
              "Save. Coordinators may create more than one group. New groups wait for senior coordinator, pastor, or admin approval before reports can be filed. Assigned groups can be edited immediately.",
            ],
          },
          {
            type: "paragraph",
            text: "Pending groups cannot receive reports, sessions, visitors, conversions, or due reminders until they are approved.",
          },
        ],
      },
      {
        id: "my-visitors",
        title: "Follow up My visitors",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Evangelism → My visitors.",
              "Members see their own invites and assignments. Coordinators can switch Scope to Mine, My groups / clusters, or Branch.",
              "Use the Open caseload, Needs attention, and Low priority cards to filter the list. Sort by Quietest first, Most recent activity, Name A–Z, Recently updated, or Newest opened.",
              "Add tasks such as call, visit, or invite to Sunday service, Bible study, fellowship, or NCC.",
              "Complete or update tasks as you follow up. The inviter, task assignee, and case assignee can complete a task. Evangelism group coordinators, cluster coordinators and assistants, and cluster seniors can also complete tasks on cases they can see. After complete, the pencil on a completed task opens Edit completion to correct the date, who completed it, and notes. Reopen task in that modal returns it to the open list. Delete task removes a mistaken task, including from that modal. Open tasks also have a delete icon.",
              "Case status is automatic: Open or Ongoing from tasks.",
              "Use Mark low priority when someone asked for space or expressed disinterest. That is not a closed case. Use Resume follow-up to return them to the active list.",
              "Use Mark deceased to close the case. If they have a person profile, their status becomes Deceased.",
            ],
          },
          {
            type: "paragraph",
            text: "A case shows Needs attention after 14 quiet days, including report attendance. Quietest and Most recent activity keep low-priority cases in a separate section. The case also closes when the visitor gets an active Lessons teacher, and reopens if Lessons drops them.",
          },
        ],
        relatedFaqIds: ["my-visitors-follow-up"],
        appHref: "/evangelism?tab=my-visitors",
        appLabel: "Open My visitors",
      },
      {
        id: "prospects-conversions",
        title: "Prospects and conversions",
        blocks: [
          {
            type: "bullets",
            items: [
              "Track invited visitors as prospects until they attend, then mark Attended.",
              "Record water baptism and Holy Ghost reception dates. Those dates update the person’s profile and Journey.",
            ],
          },
        ],
      },
      {
        id: "reports-tally",
        title: "Reports, cancelled gatherings, and Tally",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Evangelism → Reports, or use + → Submit Evangelism Report.",
              "Choose the group and meeting date, then record attendance and notes.",
              "Save the report. Due reminders follow the group’s meeting frequency: weekly, biweekly, monthly, or never for irregular groups.",
            ],
          },
          {
            type: "paragraph",
            text: "If a cluster Bible study cancels for a week, still file the evangelism weekly report. Check Gathering was cancelled and enter a short reason. You do not fill in attendance or meeting notes for a cancelled week. For a cluster-linked group, that week is excused.",
          },
          {
            type: "paragraph",
            text: "Tally shows Invited, Attended, Followed up (FF UP), NCC, Baptized, Received HG, Reached, and Unique HC. Followed up counts each visitor once when they have at least one completed follow-up task in the selected window. Followed up is not included in Unique HC. By cluster is the default and lists every cluster in the selected branch. By month is the year grid. Click a count to see names. Click a linked name to open that person’s profile overlay. Unique HC highlights the stages achieved in the selected months.",
          },
        ],
        relatedFaqIds: ["evangelism-cancelled-gathering", "tally-followed-up"],
        appHref: "/evangelism?action=submit-report",
        appLabel: "Submit an evangelism report",
      },
      {
        id: "bible-sharers-e1r1",
        title: "Each 1 Reach 1 and Bible Sharers",
        blocks: [
          {
            type: "paragraph",
            text: "Each 1 Reach 1 tracks annual conversion goals by cluster. Coordinators can create and edit goals for clusters of groups they manage.",
          },
          {
            type: "paragraph",
            text: "Bible Sharers shows who is on the roster versus who is assigned to a group, and which clusters still need a facilitator. Use + → Submit Sunday BS when that action is available for your role.",
          },
        ],
      },
    ],
  },
  {
    slug: "lessons",
    title: "Lessons (NCC)",
    summary:
      "New Converts Course: lesson content, student progress, teachers, awaiting teacher, session reports, and files.",
    audience: "all",
    appHref: "/lessons",
    appLabel: "Open Lessons",
    sections: [
      {
        id: "tabs",
        title: "Tabs",
        blocks: [
          {
            type: "paragraph",
            text: "Open Lessons for the seven-lesson New Converts Course and student progress. Members without a Lessons assignment see Content and Files only.",
          },
          {
            type: "table",
            headers: ["Tab", "Purpose"],
            rows: [
              ["Content", "Course lessons. Read-only for most users."],
              ["Progress", "Students grouped by teacher, with not started / in progress / completed counts. Completed means finished this year unless Include past years is checked."],
              ["Teachers", "Per-teacher student load, including roster teachers with no students yet. Coordinators only."],
              ["Awaiting Teacher", "Visitors who do not have a lessons teacher yet. Admins, pastors, and Lessons coordinators."],
              ["Timeline", "Lesson journey timeline for students in view"],
              ["Reports", "One-on-one teaching sessions"],
              ["Files", "Downloadable NCC lessons booklet and commitment form PDF"],
            ],
          },
          {
            type: "paragraph",
            text: "The branch filter scopes progress, enrollments, session reports, and summary stats. It defaults to your branch. HQ Lessons seniors, including HQ NCC primary, can switch branches. Lesson catalog and files stay global.",
          },
        ],
        relatedFaqIds: ["what-is-lessons", "lessons-tabs"],
        appHref: "/lessons",
        appLabel: "Open Lessons",
      },
      {
        id: "teacher-workflow",
        title: "Assign lessons and log a session",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Lessons → Progress.",
              "Select students and click Assign Lessons.",
              "To log a session, go to Reports or use + → Log Lesson Session.",
              "Record the date, lesson, student, and notes, then save.",
            ],
          },
          {
            type: "paragraph",
            text: "Teachers only see their assigned students, and the teacher filter defaults to themselves. When you log a session, the student list comes from active enrollments: teachers pick their assigned students, and coordinators pick enrolled students in the current view. Progress moves from Not started → In Progress → Completed. Completed on Progress and Teachers means finished this year unless you check Include past years. Teachers may request students for themselves; requests stay pending until a Lessons coordinator, NCC primary or support, admin, or pastor approves.",
          },
        ],
        relatedFaqIds: ["assign-and-log"],
        appHref: "/lessons?action=log-session",
        appLabel: "Log a lesson session",
      },
      {
        id: "awaiting-and-files",
        title: "Awaiting Teacher and files",
        blocks: [
          {
            type: "paragraph",
            text: "Awaiting Teacher lists visitors who do not have a lessons teacher yet. Assigning a teacher also enrolls them in the current lessons.",
          },
          {
            type: "paragraph",
            text: "Files has the NCC booklet and commitment form PDFs. Mark signatures from a student’s progress modal. Lesson catalog changes and booklet or commitment-form uploads are limited to Admins, HQ Pastors, HQ Lessons Coordinators, and HQ Senior Coordinators.",
          },
        ],
        relatedFaqIds: ["cannot-edit-catalog"],
      },
    ],
  },
  {
    slug: "sunday-school",
    title: "Sunday School",
    summary: "Classes by age category, enrollment, sessions, and attendance.",
    audience: "all",
    appHref: "/sunday-school",
    appLabel: "Open Sunday School",
    sections: [
      {
        id: "overview",
        title: "What you can do",
        blocks: [
          {
            type: "bullets",
            items: [
              "Categories — Kids, Teens, Young Adults, and other age groups. Coordinators can use Manage Categories.",
              "Classes — teachers, room, meeting time, and yearly theme.",
              "Enrollment — add students individually or in bulk.",
              "Sessions — schedule classes, including recurring sessions.",
              "Attendance — tied to calendar events; present / absent / excused.",
            ],
          },
          {
            type: "paragraph",
            text: "Teachers see their classes. Coordinators see broader class lists and summary stats. Plain members can browse Sunday School with limited data, and summary stats stay hidden from them.",
          },
        ],
        relatedFaqIds: ["sunday-school"],
        appHref: "/sunday-school",
        appLabel: "Open Sunday School",
      },
      {
        id: "teacher-flow",
        title: "Typical teacher flow",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Sunday School and select your class.",
              "Review enrolled students.",
              "Open a session and record attendance.",
              "Use the attendance report to review who was present, absent, or excused.",
            ],
          },
        ],
      },
    ],
  },
  {
    slug: "events",
    title: "Events",
    summary:
      "Church calendar, creating and editing events, attendance, check-in, and facilities bookings.",
    audience: "all",
    appHref: "/events",
    appLabel: "Open Events",
    sections: [
      {
        id: "browse",
        title: "Browse the calendar",
        blocks: [
          {
            type: "paragraph",
            text: "Open Events for the church calendar. Switch between calendar and list views, and filter by type, month, or year. Recurring events such as weekly Sunday Service generate occurrences you can open individually. Members see approved events. Pending room requests stay visible to the requester and to approvers.",
          },
        ],
        relatedFaqIds: ["events-ministries"],
        appHref: "/events",
        appLabel: "Open Events",
      },
      {
        id: "create-edit",
        title: "Create, edit, or delete an event",
        blocks: [
          {
            type: "steps",
            items: [
              "Coordinators use + → Create Event or the Events page button.",
              "Enter title, type, date and time, room, and other details, then save.",
              "Admin, Pastor, and Events coordinators publish immediately when there is no schedule conflict.",
              "Coordinators of another module can request a room and time. The booking stays pending until Events leadership approves or rejects it.",
            ],
          },
          {
            type: "paragraph",
            text: "When you edit or delete a recurring event, you are asked whether the change applies to this occurrence, this and following occurrences, or the entire series. Removing one week does not delete the rest of the schedule. Entire series applies to the event you opened, not weeks already split into a separate event.",
          },
        ],
        appHref: "/events?action=create",
        appLabel: "Create an event",
      },
      {
        id: "attendance-check-in",
        title: "Attendance and check-in",
        blocks: [
          {
            type: "bullets",
            items: [
              "Take attendance by opening an event occurrence and using the attendance panel.",
              "Staff check-in is for people with Events write access. Open it from the event occurrence.",
              "Online self-check-in lets attendees check in themselves when it is available. Self-check-in stays closed until the event is approved.",
              "Guest check-in is for Events writers to record visitors at the door. Guest check-in may set first activity when the event type counts as activity.",
            ],
          },
        ],
      },
      {
        id: "facilities",
        title: "Rooms, equipment, and vehicles",
        blocks: [
          {
            type: "paragraph",
            text: "Events leadership can manage rooms, event types, equipment, and vehicles from the Events page. Facilities bookings cover equipment and vehicle requests, including approve, reject, handoff, driver assignment, and trip logs where those workflows apply.",
          },
        ],
      },
    ],
  },
  {
    slug: "ministries",
    title: "Ministries",
    summary: "Serving teams, rosters, coordinators, and duty schedules.",
    audience: "all",
    appHref: "/ministries",
    appLabel: "Open Ministries",
    sections: [
      {
        id: "browse",
        title: "Browse ministries",
        blocks: [
          {
            type: "paragraph",
            text: "Open Ministries to see teams serving in worship, outreach, care, logistics, and more. Browse by category and meeting cadence. You can view primary and support coordinators and team members for ministries in your scope.",
          },
          {
            type: "paragraph",
            text: "Ministries are either branch-scoped or national. You see your own-branch ministries plus national ministries. Admins and HQ pastors see everything.",
          },
        ],
        relatedFaqIds: ["events-ministries"],
        appHref: "/ministries",
        appLabel: "Open Ministries",
      },
      {
        id: "manage",
        title: "Create, update, and schedule",
        blocks: [
          {
            type: "steps",
            items: [
              "Coordinators create or update a ministry record with category, meeting schedule, and location.",
              "Add primary and support coordinators and team members to the roster.",
              "Open a ministry and use Duty schedule → Open schedule to manage serving dates when you have roster access.",
            ],
          },
          {
            type: "paragraph",
            text: "National ministries can be created by Admin, HQ Pastor, or a Senior Ministries coordinator. Branch pastors and non-senior coordinators create branch ministries for their own branch.",
          },
        ],
      },
    ],
  },
  {
    slug: "finance",
    title: "Finance",
    summary: "Donations, weekly offerings, and pledges for people with finance access.",
    audience: "all",
    appHref: "/finance",
    appLabel: "Open Finance",
    sections: [
      {
        id: "who",
        title: "Who can use Finance",
        blocks: [
          {
            type: "paragraph",
            text: "Finance is available to Admins and Pastors, and to finance module coordinators where that module is enabled. Members without finance access will not see it in the sidebar.",
          },
        ],
        relatedFaqIds: ["finance"],
      },
      {
        id: "areas",
        title: "Donations, offerings, and pledges",
        blocks: [
          {
            type: "table",
            headers: ["Area", "Purpose"],
            rows: [
              ["Donations", "Record gifts with receipt numbers, purpose, and payment method"],
              ["Offerings", "Weekly service offerings"],
              ["Pledges", "Track pledges and contributions toward goals"],
            ],
          },
          {
            type: "steps",
            items: [
              "Open Finance.",
              "Use date filters on the overview to review giving for a period.",
              "Record a donation, offering, or pledge with the matching form.",
              "Edit or review entries from the lists on the page.",
            ],
          },
        ],
        appHref: "/finance",
        appLabel: "Open Finance",
      },
    ],
  },
  {
    slug: "analytics",
    title: "Analytics",
    summary: "Charts and reports for Admins and Pastors.",
    audience: "all",
    appHref: "/analytics",
    appLabel: "Open Analytics",
    sections: [
      {
        id: "who",
        title: "Who can open Analytics",
        blocks: [
          {
            type: "paragraph",
            text: "Analytics is available to Admins and Pastors. It provides charts and reports on engagement, demographics, baptism milestones, giving, and more.",
          },
        ],
        relatedFaqIds: ["stats-hidden"],
        appHref: "/analytics",
        appLabel: "Open Analytics",
      },
      {
        id: "tabs",
        title: "Tabs",
        blocks: [
          {
            type: "table",
            headers: ["Tab", "What it shows"],
            rows: [
              ["Overview", "Cross-module headline KPIs. Click a card to open the full dashboard."],
              ["V2B", "Visitor to Brethren pipeline, conversion trends, and drop-off"],
              ["E1R1", "The same people tally as Evangelism → Tally, by cluster or by month, including Followed up and Unique HC"],
              ["Engagement", "Sunday Service headcount plus cluster and evangelism attendance trends"],
              ["NCC", "Lesson progress, participant status, and unassigned visitors"],
              ["CYM", "Sunday School enrollment, attendance, and formation coverage"],
              ["Compliance", "Cluster report submission rates, overdue tasks, and at-risk clusters"],
              ["Stewardship", "Giving totals, monthly trends, offerings, and pledge fulfillment"],
              ["People", "Membership composition, demographics, baptism milestones, and family/cluster coverage"],
              ["Builder", "Pick a report subject, set filters, preview metrics, and export CSV"],
            ],
          },
        ],
      },
    ],
  },
  {
    slug: "access",
    title: "Access levels",
    summary:
      "How roles, module assignments, and branch scope decide what you can see and do.",
    audience: "all",
    sections: [
      {
        id: "how-access-works",
        title: "How access works",
        blocks: [
          {
            type: "paragraph",
            text: "The Lighthouse uses two layers of access. Your base role is set on your account: Admin, Pastor, Member, or Visitor. Module assignments are optional extras that grant coordinator, assistant, teacher, reporter, or bible-sharer capabilities inside a specific module.",
          },
          {
            type: "paragraph",
            text: "A cluster coordinator is typically a Member or Pastor who also has a Cluster → Coordinator assignment. Some oversight roles come from a ministry roster, notably Cluster Committee Primary and Support. Your branch further limits what data you see unless you are an Admin, an HQ Pastor, an HQ Senior Coordinator, or the HQ Cluster Committee Primary Coordinator.",
          },
        ],
        relatedFaqIds: ["roles-vs-assignments", "branch-locked", "module-missing"],
      },
      {
        id: "base-roles",
        title: "Base roles",
        blocks: [
          {
            type: "table",
            headers: ["Role", "Can log in?", "Typical use"],
            rows: [
              ["Admin", "Yes", "Full system access; manages users, branches, modules, and coordinator assignments"],
              ["Pastor", "Yes", "Pastoral oversight; broad read/write in their branch, or all branches if HQ"],
              ["Member", "Yes", "Regular member; read-mostly unless given module assignments"],
              ["Visitor", "No", "Guest record only"],
            ],
          },
          {
            type: "paragraph",
            text: "Without module assignments, a Member can view themselves and their family, browse enabled modules with limited data, and add Visitors. Vital dates stay locked unless the editor is Admin, Pastor, or a cluster coordinator for that person’s cluster.",
          },
        ],
        relatedFaqIds: ["visitors-login", "see-only-self", "who-can-edit"],
      },
      {
        id: "assignments",
        title: "Module assignments",
        blocks: [
          {
            type: "table",
            headers: ["Level", "Summary"],
            rows: [
              ["Senior Coordinator", "Module-wide oversight; branch-scoped unless HQ"],
              ["Coordinator", "Leadership scoped to assigned clusters, groups, or classes where the module requires it"],
              ["Assistant Coordinator", "Cluster only. Day-to-day ops on assisted clusters; cannot change leadership or deactivate"],
              ["Teacher", "Sunday School or Lessons instruction"],
              ["Bible Sharer", "Evangelism group facilitation and reports for assigned groups"],
              ["Reporter", "Weekly reports only for Cluster or Evangelism"],
            ],
          },
          {
            type: "paragraph",
            text: "A person can hold multiple assignments. Access is combined: you see the union of everything your assignments allow. The app reads assignments from your login profile.",
          },
        ],
      },
      {
        id: "quick-matrix",
        title: "Quick reference",
        blocks: [
          {
            type: "table",
            headers: ["I am a…", "People edit", "Cluster reports", "Events create"],
            rows: [
              ["Admin", "All", "All", "All"],
              ["Pastor", "All in branch", "All in branch", "All in branch"],
              ["Member", "Self only", "No", "No"],
              ["Cluster Coordinator", "Scoped", "Yes, scoped", "Request / pending"],
              ["Cluster Reporter", "Visitors only", "Yes, assigned", "No"],
              ["Lessons Teacher", "Students", "No", "No"],
              ["Events Coordinator", "Visitors only", "No", "Publish"],
            ],
          },
          {
            type: "callout",
            text: "If a sidebar module is missing, an admin may have disabled it, or you may need a module assignment. Ask an administrator rather than sharing another person’s login.",
          },
        ],
        relatedFaqIds: ["admin-help"],
      },
    ],
  },
  {
    slug: "user-management",
    title: "User management",
    summary:
      "Admin steps for creating accounts, resetting passwords, assigning module access, and managing admin settings.",
    audience: "admin",
    appHref: "/admin-settings",
    appLabel: "Open Admin Settings",
    sections: [
      {
        id: "before-you-start",
        title: "Before you start",
        blocks: [
          {
            type: "bullets",
            items: [
              "You need an ADMIN account. Each admin should have their own login.",
              "Use the main web app, not Django admin.",
              "Have the person’s first name, last name, and branch ready before creating them.",
              "For login-capable users, set or auto-generate a temporary password.",
            ],
          },
        ],
        appHref: "/admin-settings",
        appLabel: "Open Admin Settings",
      },
      {
        id: "create-user",
        title: "Create a new user",
        blocks: [
          {
            type: "steps",
            items: [
              "Open People and click Add Person, or use + → Add Person.",
              "On Basic Info, enter first name, last name, and branch. Email is recommended. Username is generated from the name.",
              "In Account & Role, choose Member, Visitor, Pastor, or Admin, and set status.",
              "If the role is not Visitor, use Login access to auto-generate a temporary password or set one manually. Manual passwords need at least 8 characters, with at least one letter and one number.",
              "Save. Copy the username and temporary password from the success dialog and share them securely.",
              "Tell the new user to sign in and change their password on first login.",
            ],
          },
          {
            type: "paragraph",
            text: "When editing a person and changing status, a reason is required for Semi-active, Inactive, Dormant, Fall Away, or Deceased. Only an Admin can change a username after create.",
          },
        ],
        appHref: "/people?action=create",
        appLabel: "Add a person",
      },
      {
        id: "reset-password",
        title: "Reset a password",
        blocks: [
          {
            type: "paragraph",
            text: "From the person’s profile, click Reset password. Choose auto-generate or a manual temporary password, then share the credentials securely. This option is not available for Visitors.",
          },
          {
            type: "paragraph",
            text: "You can also open Admin Settings → Password Resets and approve or reject pending requests. Approved resets use a default temporary password unless you reset from the profile instead.",
          },
          {
            type: "paragraph",
            text: "Use Admin Settings → Locked Accounts to review and unlock accounts that were locked after failed sign-in attempts.",
          },
        ],
        appHref: "/admin-settings",
        appLabel: "Open Admin Settings",
      },
      {
        id: "assign-access",
        title: "Assign module coordinator access",
        blocks: [
          {
            type: "steps",
            items: [
              "Open Admin Settings → Module Coordinators.",
              "Click Create Assignment for one row, or Bulk assign to add several resources or modules at once.",
              "Select the person. Admin accounts are not listed.",
              "Select module and level, then choose module-wide or resource-specific scope.",
              "Save and verify with the Module and Level filters, or from the person’s profile.",
            ],
          },
          {
            type: "table",
            headers: ["Module", "Levels", "Resource-specific?"],
            rows: [
              ["Cluster", "Coordinator, Assistant, Senior Coordinator, Reporter", "Coordinator / Assistant / Reporter: pick cluster(s)"],
              ["Evangelism", "Coordinator, Senior Coordinator, Bible Sharer, Reporter", "Yes — evangelism group(s)"],
              ["Sunday School", "Coordinator, Senior Coordinator, Teacher", "Yes — class(es)"],
              ["Lessons", "Coordinator, Senior Coordinator, Teacher", "Module-wide only"],
              ["Events", "Coordinator, Senior Coordinator", "Module-wide only"],
              ["Ministries", "Coordinator, Senior Coordinator", "Module-wide only"],
              ["Finance", "Coordinator, Senior Coordinator", "Module-wide only"],
            ],
          },
          {
            type: "paragraph",
            text: "Cluster leadership fields on a cluster record sync matching Cluster assignments. Cluster Committee Primary and Support come from the Cluster Committee ministry roster, not from a Senior Coordinator row.",
          },
        ],
        appHref: "/admin-settings",
        appLabel: "Open Module Coordinators",
      },
      {
        id: "other-admin-tabs",
        title: "Other Admin Settings tabs",
        blocks: [
          {
            type: "table",
            headers: ["Tab", "Purpose"],
            rows: [
              ["Overview", "Admin home for account and system tasks"],
              ["Password Resets", "Approve or reject password reset requests"],
              ["Locked Accounts", "Review and unlock locked logins"],
              ["Audit Logs", "Review recorded admin and system actions"],
              ["Module Coordinators", "Create and review module assignments"],
              ["Module Controls", "Turn modules on or off for the church"],
              ["Branches", "Manage church locations"],
              ["People Duplicates", "Review and resolve duplicate person records"],
              ["Admin Accounts", "Manage administrator accounts"],
            ],
          },
          {
            type: "paragraph",
            text: "To onboard another administrator, create the person with role Admin, set their branch, and share a temporary password. Do not share your own admin password.",
          },
        ],
        appHref: "/admin-settings",
        appLabel: "Open Admin Settings",
      },
    ],
  },
];
