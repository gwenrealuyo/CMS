export type FaqItem = {
  id: string;
  question: string;
  answer: string;
};

export type FaqCategory = {
  id: string;
  title: string;
  items: FaqItem[];
};

/** Curated end-user FAQs from USER_GUIDE and ACCESS_LEVELS_GUIDE. */
export const faqCategories: FaqCategory[] = [
  {
    id: "sign-in",
    title: "Sign in & account",
    items: [
      {
        id: "how-sign-in",
        question: "How do I sign in?",
        answer:
          "Open The Lighthouse in your browser, go to the Login page, enter your username and password, then click Sign in. If this is your first login with a temporary password, you will be asked to change your password before continuing.",
      },
      {
        id: "forgot-password",
        question: "I forgot my password. What should I do?",
        answer:
          "On the login page, click Forgot password and follow the instructions to contact an administrator. An admin can reset your password from your profile or from Admin Settings → Password Resets.",
      },
      {
        id: "my-record",
        question: "Where can I see my own profile and Journey?",
        answer:
          "Open My record from the profile menu (top right). You will see your full profile and Journey timeline. Use Account settings (/profile) to update your name, email, photo, and password.",
      },
      {
        id: "visitors-login",
        question: "Can Visitors log in?",
        answer:
          "No. Visitor is a guest record only — staff track visitors in the directory, but Visitors cannot sign in to the app.",
      },
    ],
  },
  {
    id: "access",
    title: "Access & menus",
    items: [
      {
        id: "module-missing",
        question: "Why is a module missing from the sidebar?",
        answer:
          "Your administrator may have disabled that module, or you may not have access to it. Ask an admin to check Admin Settings → Module Controls and your role or module assignments.",
      },
      {
        id: "roles-vs-assignments",
        question: "What is the difference between my role and module assignments?",
        answer:
          "Your base role (Admin, Pastor, or Member) is set on your account. Module assignments are optional extras that grant coordinator, teacher, reporter, or bible-sharer access within a specific module (for example Cluster → Coordinator). Access from all your assignments is combined.",
      },
      {
        id: "branch-locked",
        question: "Why is my branch filter locked?",
        answer:
          "Some roles can only view their own branch’s data. Admins, HQ Pastors, and HQ Senior Coordinators can see across branches; most other users stay scoped to their campus.",
      },
      {
        id: "stats-hidden",
        question: "Why don’t I see summary stats or Analytics?",
        answer:
          "Summary stats in some modules are limited to coordinators, pastors, and admins. Lessons teachers can see NCC stat cards for their assigned students. Analytics is available to Admins and Pastors only.",
      },
    ],
  },
  {
    id: "people",
    title: "People & families",
    items: [
      {
        id: "who-can-edit",
        question: "Who can add or edit people?",
        answer:
          "Admins and Pastors can add and edit people in their scope. Module coordinators can also add and edit people in their scope. Plain Members (with no coordinator assignment) can add Visitors only, and view themselves and their family.",
      },
      {
        id: "see-only-self",
        question: "Why do I only see myself or my family in People?",
        answer:
          "Plain Members without module assignments typically see only themselves and their family. If you need a wider directory view, ask an administrator to add a module assignment.",
      },
      {
        id: "what-is-journey",
        question: "What is Journey?",
        answer:
          "Journey is the timeline on a person’s profile. It shows spiritual milestones and activity such as baptism, cluster attendance, lessons, events, and notes.",
      },
      {
        id: "families",
        question: "How do families work?",
        answer:
          "Use People → Families to create a household, assign a family leader, add members, and optionally link the family to a cluster. Creating and editing families is available to Admins, Pastors, and Cluster coordinators (senior or non-senior). Plain Members can view their own family but cannot create or edit, and do not see the unassigned-members list.",
      },
      {
        id: "person-form-5x5-cord",
        question: "How do I set a person’s 5x5 Cord on the People form?",
        answer:
          "For members (and other non-visitor roles), the Relationships section includes a 5x5 Cord field. Choosing an inviter can prefill cluster and cord; you can still change them afterward. The cord field is hidden while the person is a Visitor—choosing an inviter still stores that inviter’s cord as the visitor’s intended cord until they become a member (for example after water baptism).",
      },
      {
        id: "where-cord-name-shows",
        question: "Where does a person’s 5x5 Cord name appear?",
        answer:
          "When a person has a cord (active membership, or an intended cord for a visitor), the cord name shows on their People profile Quick Facts, in global search under People results (with status, cluster code, and branch), and in Evangelism People Tally (E1R1) drilldown rows next to role and status. Cluster member cards also show a cord chip when they are on a cord.",
      },
    ],
  },
  {
    id: "clusters",
    title: "Clusters",
    items: [
      {
        id: "submit-report",
        question: "How do I submit a weekly cluster report?",
        answer:
          "Go to Clusters, or use Dashboard → Submit Report or + → Submit Cluster Report. Select your cluster, enter the meeting date, gathering type (Physical / Online / Hybrid), and attendance. Add activities, prayer requests, and other notes as needed, then save. Attendance is reflected on each person’s Journey.",
      },
      {
        id: "cancelled-gathering",
        question: "What if our cluster cancels a gathering for a week?",
        answer:
          "Still file the weekly report for that week. On the report form, check Gathering was cancelled and enter a short reason. That week is excused: it does not count as a missed report, and it does not count as a meeting for attendance, offerings, or gathering type. Filing it keeps the cluster from looking overdue. Senior coordinators still see that week and the reason on the compliance table. A week with no report at all still counts as missing.",
      },
      {
        id: "cannot-submit",
        question: "Why can’t I submit a cluster report?",
        answer:
          "You need a Cluster module assignment for that cluster (for example Coordinator or Reporter). Regular members can view their own cluster in read-only mode but cannot submit reports unless they have an assignment.",
      },
      {
        id: "cluster-tabs",
        question: "What are the Clusters tabs for?",
        answer:
          "Clusters shows group details (members, families, 5x5 Cords, coordinator, schedule, and Cluster Care). Reports lists submitted weekly reports. Compliance is an oversight view for senior cluster coordinators.",
      },
      {
        id: "what-is-5x5-cord",
        question: "What is a 5x5 Cord?",
        answer:
          "A 5x5 Cord is a small care group of about five people inside a cluster. Cords do not replace cluster gatherings—they help members check on and follow up with each other so no one drifts alone. The idea comes from Ecclesiastes 4:12: “A cord… is not quickly broken”—we form small cords of five so each person is held by others. Only ACTIVE and SEMIACTIVE cluster members ages 12 and above are required to be in a cord (not visitors, fully inactive people, or children under 12). Family members do not have to be in the same cord. Cord cards list members by nickname (or first name) plus surname initial, such as “Bing H.”. The cord name row also shows “Sub-coordinator:” with their name, and the first member chip, marked with a star, is that same person. Cards also show visitors invited by those members with a small person-plus icon—those visitors are display-only, not cord members.",
      },
      {
        id: "who-manages-5x5-cords",
        question: "Who can create or edit 5x5 Cords?",
        answer:
          "Cluster coordinators for that cluster, Cluster senior coordinators, Pastors, and Admins. Reporters and regular members can view cords but cannot change them. Each cord has one sub-coordinator. That person can submit weekly cluster reports like a cluster reporter (unless they already have a higher cluster role such as coordinator or assistant). On a cluster’s detail, managers can create a cord or use Edit on a cord card; Deactivate is at the bottom left of the edit form.",
      },
      {
        id: "5x5-cord-care",
        question: "How do 5x5 Cords relate to Cluster Care?",
        answer:
          "Follow-up and pastoral notes stay on Cluster Care (member care cases). Cord cards show how many open care cases their members have. Within a cluster, the Care list is grouped by 5x5 Cord, and you can assign follow-up to the cord’s sub-coordinator when helpful. There is no separate cord check-in log.",
      },
      {
        id: "5x5-unassigned-eligible",
        question: "What does “Unassigned eligible” mean on a cluster?",
        answer:
          "It lists ACTIVE and SEMIACTIVE cluster members ages 12 and above who are not yet in any 5x5 Cord. Children under 12 are not required to have a cord and do not appear here. People without a birth date still appear until age is known. The section is collapsed by default—click the header to expand and see who still needs to be grouped. Soft target size is five members per cord; smaller or larger cords are allowed with a size warning.",
      },
      {
        id: "5x5-visitor-intended-cord",
        question: "Do visitors join a 5x5 Cord?",
        answer:
          "Visitors are not cord members. On a cord card you may see invited visitors (people whose inviter is on that cord) marked with a small person-plus icon for awareness only. The People form hides the 5x5 Cord field for visitors; choosing an inviter still stores that inviter’s cord as their intended cord until they become a member. Existing visitors are not backfilled automatically—only new or updated records going forward.",
      },
    ],
  },
  {
    id: "lessons",
    title: "Lessons (NCC)",
    items: [
      {
        id: "what-is-lessons",
        question: "What is Lessons (NCC)?",
        answer:
          "Lessons is the seven-lesson New Converts Course. Teachers and coordinators assign lessons, log session reports, and track commitment forms. Progress moves from Not started → In Progress → Completed.",
      },
      {
        id: "lessons-tabs",
        question: "What are the Lessons tabs for?",
        answer:
          "Content shows the course lessons (read-only for most users). Progress lists who is assigned which lesson and their completion status. Completed means finished this year unless Include past years is checked. Teachers (coordinators only) shows each teacher's student load, including roster teachers with no students yet; click a teacher to open Progress filtered to that teacher's students. Awaiting Teacher (admins, pastors, and Lessons coordinators) lists visitors who do not have a lessons teacher yet; assigning one also enrolls them in the current lessons. Reports is for one-on-one teaching sessions. Files has the downloadable NCC lessons booklet and the commitment form PDF. Members without a Lessons assignment only see Content and Files. Lessons teachers do not see the Teachers or Awaiting Teacher tabs.",
      },
      {
        id: "assign-and-log",
        question: "How do I assign lessons and log a session?",
        answer:
          "On Student Progress, select students and click Assign Lessons. To log a session, go to Session Reports or use + → Log Lesson Session, then record the date, lesson, student, and notes. The student list comes from active enrollments. Teachers only see their assigned students; the teacher filter defaults to themselves. Progress Completed means finished this year unless you check Include past years.",
      },
      {
        id: "cannot-edit-catalog",
        question: "Why can’t I edit lesson content or upload the commitment form?",
        answer:
          "Lesson catalog (create, edit, or deactivate lessons) and the global commitment-form and NCC lessons booklet uploads are limited to Admins, HQ Pastors, HQ Lessons Coordinators, and HQ Senior Coordinators. Teachers cannot manage catalog content.",
      },
    ],
  },
  {
    id: "other-modules",
    title: "Other modules",
    items: [
      {
        id: "evangelism",
        question: "What can I do in Evangelism?",
        answer:
          "Evangelism covers Bible study groups, visitor follow-up, and conversion tracking. Coordinators manage groups and prospects, record baptisms and Holy Ghost reception, and submit evangelism reports. Use + → Submit Evangelism Report when available for your role. My visitors is the follow-up caseload until a visitor enrolls in Lessons.",
      },
      {
        id: "my-visitors-follow-up",
        question: "How does My visitors follow-up work?",
        answer:
          "Open Evangelism → My visitors. Members see their own invites and assignments. Coordinators can switch Scope to Mine, My groups / clusters, or Branch. Add tasks, then complete them as you follow up. The inviter, task assignee, and case assignee can complete a task; evangelism group coordinators, cluster coordinators and assistants, and cluster seniors can also complete tasks on cases they can see. After complete, the pencil opens Edit completion to correct the date, who completed it, and notes; Reopen task in that modal returns it to the open list. Delete task removes a mistaken task. Mark low priority pauses a case without closing it; Resume follow-up returns it to the active list. Needs attention appears after 14 quiet days.",
      },
      {
        id: "tally-followed-up",
        question: "What does Followed up (FF UP) mean on the Evangelism Tally?",
        answer:
          "Followed up counts each visitor once when they have at least one completed follow-up task in the selected months. Extra completed tasks for the same visitor still count as one. Followed up is not included in Unique HC.",
      },
      {
        id: "evangelism-cancelled-gathering",
        question: "What if a cluster Bible study cancels for a week?",
        answer:
          "Still file the evangelism weekly report for that week. On the report form, check Gathering was cancelled and enter a short reason. You do not fill in attendance or meeting notes for a cancelled week. For a cluster-linked group, that week is excused: it does not count as a missed report, and it does not count as a meeting for attendance or the weekly tally. A held report from another group on the same cluster still covers the week. Groups that are not linked to a cluster are still expected to report on their own schedule — weekly, every two weeks, or monthly. Irregular groups are not held to that schedule. A cancellation excuses only that group's own report. Senior coordinators still see each excused week and its reason on the compliance table. A week with no report at all still counts as missing.",
      },
      {
        id: "sunday-school",
        question: "What is Sunday School for?",
        answer:
          "Sunday School manages classes by age category, enrollment, sessions, and attendance. Teachers see their classes; coordinators see broader class lists and summary stats.",
      },
      {
        id: "events-ministries",
        question: "How do Events and Ministries work?",
        answer:
          "Events is the church calendar — browse calendar or list views, create events (if you have access), and take attendance on occurrences. Ministries lists serving teams by category; coordinators can create and update ministry records.",
      },
      {
        id: "finance",
        question: "Who can use Finance?",
        answer:
          "Finance (donations, offerings, pledges) is available to Admins and Pastors, and to finance module coordinators where that module is enabled. Members without finance access will not see it in the sidebar.",
      },
    ],
  },
  {
    id: "more-help",
    title: "Getting more help",
    items: [
      {
        id: "admin-help",
        question: "Who do I contact for account or access problems?",
        answer:
          "Account creation, password resets, and module assignments are handled by Administrators. For technical issues (site down, login errors), contact your church’s system administrator.",
      },
      {
        id: "search-quick-actions",
        question: "How do search and the + menu work?",
        answer:
          "The top search bar finds people, families, clusters, events, ministries, evangelism groups, Sunday School classes, and prospects. People results show status plus cluster code, 5x5 Cord name (when set), and branch. The + menu offers quick actions (Add Visitor, Submit Report, Create Event, and more) based on your role.",
      },
      {
        id: "notifications",
        question: "What are the bell notifications?",
        answer:
          "The bell icon shows alerts such as overdue cluster or evangelism reports, password reset requests (for admins), follow-up reminders, and recent activity confirmations.",
      },
    ],
  },
];
