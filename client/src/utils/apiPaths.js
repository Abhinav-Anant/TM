export const BASE_URL = ``;
// export const BASE_URL = `https://task-management-9zav.onrender.com`;


export const API_PATHS = {
    AUTH: {
        REGISTER: "/api/auth/register", // Register a new user (Admin or Member)
        LOGIN: "/api/auth/login", // Authenticate user & return JWT token
        LOGOUT: "/api/auth/logout", // Clear the session cookie
        GET_PROFILE: "/api/auth/profile", // Get logged-in user details
        UPDATE_PROFILE: "/api/auth/profile", // Update own name / WhatsApp number
    },
    USERS: {
        GET_ALL_USERS: "/api/users", // Get all users (Admin only)
        GET_USER_BY_ID: (userId) => `/api/users/${userId}`, // Get user by ID
        CREATE_USER: "/api/users", // Create a new user (Admin only)
        IMPORT_MEMBERS: "/api/users/import", // Bulk-create members from a CSV (Admin only)
        RESET_PASSWORD: (userId) => `/api/users/${userId}/password`, // Admin sets a head's or member's password
        UPDATE_USER: (userId) => `/api/users/${userId}`, // Update user details
        SET_ROLE: (userId) => `/api/users/${userId}/role`, // { role } (superadmin only)
        SET_ACTIVE: (userId) => `/api/users/${userId}/active`, // { active } - deactivate or reactivate (Admin only)
        AVATAR: (userId) => `/api/users/${userId}/avatar`, // PUT multipart "image" / DELETE - self, or admin for anyone
    },
    TASKS: {
        GET_DASHBOARD_DATA: "/api/tasks/dashboard-data", // Get Dashboard Data
        GET_USER_DASHBOARD_DATA: "/api/tasks/user-dashboard-data", // Get User Dashboard Data
        GET_ANALYTICS: "/api/tasks/analytics", // Progress + completion analytics
        GET_CATEGORIES: "/api/tasks/categories", // Distinct categories in scope
        GET_TAGS: "/api/tasks/tags", // Distinct tags in scope
        MY_DASHBOARD: "/api/tasks/my-dashboard", // Own counts: overdue, due today, in progress, upcoming, done this week
        COMPANY_DASHBOARD: "/api/tasks/company-dashboard", // Admin: employees, departments, projects, active projects
        ATTACH: (taskId) => `/api/tasks/${taskId}/attachments`, // { urls } - attach files you uploaded
        MANAGER_DASHBOARD: "/api/tasks/manager-dashboard", // Admin/head: totals + per-employee table
        TIME: (taskId) => `/api/tasks/${taskId}/time`, // { estimatedMinutes, actualMinutes }
        TIMER_START: (taskId) => `/api/tasks/${taskId}/timer/start`,
        TIMER_STOP: (taskId) => `/api/tasks/${taskId}/timer/stop`,
        WATCH: (taskId) => `/api/tasks/${taskId}/watch`, // { watching }
        BLOCKED_BY: (taskId) => `/api/tasks/${taskId}/blocked-by`, // { blockedBy: [taskId] }
        SUBTASKS: (taskId) => `/api/tasks/${taskId}/subtasks`, // POST; PUT/DELETE add /:subId
        GET_ALL_TASKS: "/api/tasks", // Get all tasks (Admin: all, User: only assigned)
        GET_TASK_BY_ID: (taskId) => `/api/tasks/${taskId}`, // Get task by ID
        CREATE_TASK: "/api/tasks", // Create a new task (Admin only)
        UPDATE_TASK: (taskId) => `/api/tasks/${taskId}`, // Update task details
        DELETE_TASK: (taskId) => `/api/tasks/${taskId}`, // Delete a task (Admin only)
        UPDATE_TASK_STATUS: (taskId) => `/api/tasks/${taskId}/status`, // Update task status
        REVIEW_TASK: (taskId) => `/api/tasks/${taskId}/review`, // { action: approve|reject, note }
        UPDATE_TODO_CHECKLIST: (taskId) => `/api/tasks/${taskId}/todo`, // Update todo checklist
        UPLOAD_ATTACHMENTS: "/api/tasks/upload", // Upload task files (multipart)
        ADD_COMMENT: (taskId) => `/api/tasks/${taskId}/comments`, // Post a comment
        DELETE_COMMENT: (taskId, commentId) => `/api/tasks/${taskId}/comments/${commentId}`,
    },
    MESSAGES: {
        THREAD: "/api/messages",                           // ?task= | ?lead= - every message on the record, oldest first
        SEND: "/api/messages",                             // { task | lead, to, text, requireAck }
        RECIPIENTS: "/api/messages/recipients",            // ?task= | ?lead= - who can be messaged on it
        PENDING: "/api/messages/pending",                  // sent to me, waiting for my acknowledgement
        WAITING: "/api/messages/waiting",                  // sent by me, not yet acknowledged
        MINE: "/api/messages/mine",                        // latest sent to or by me, on any record
        COUNTS: "/api/messages/counts",                    // { pending, waiting }
        ACK: (id) => `/api/messages/${id}/ack`,            // { note }
    },
    RESOURCES: {
        BASE: "/api/resources",                            // GET (?all=1 admin) { resources, types }; POST admin
        ONE: (id) => `/api/resources/${id}`,               // PUT / DELETE admin
    },
    BOOKINGS: {
        BASE: "/api/bookings",                             // GET ?view=mine|approvals|upcoming or ?resource&start&end; POST { resource, start, end, purpose }
        APPROVAL_COUNT: "/api/bookings/approval-count",    // { count }
        APPROVE: (id) => `/api/bookings/${id}/approve`,    // { note }
        REJECT: (id) => `/api/bookings/${id}/reject`,      // { note }
        CANCEL: (id) => `/api/bookings/${id}/cancel`,      // { note }
    },
    EXPENSES: {
        BASE: "/api/expenses",                             // GET ?view=mine|approvals|all&status=&month=YYYY-MM; POST a claim
        OPTIONS: "/api/expenses/options",                  // { departments, categories, payMethods, receiptAbove, today }
        APPROVAL_COUNT: "/api/expenses/approval-count",    // { count }
        UPLOAD: "/api/expenses/upload",                    // multipart "files" (images / PDF) -> { files: [{ name, size, url }] }
        APPROVE: (id) => `/api/expenses/${id}/approve`,    // { note? }
        REJECT: (id) => `/api/expenses/${id}/reject`,      // { note } required
        WITHDRAW: (id) => `/api/expenses/${id}/withdraw`,
        PAY: (id) => `/api/expenses/${id}/pay`,            // { method, reference?, paidOn? } admin
    },
    AI: {
        STATUS: "/api/ai/status",                          // { available, features } - managers
        BRIEFING: "/api/ai/briefing",                      // ?refresh=1 - { facts, summary, unavailable }
        DEPARTMENT_HEALTH: (id) => `/api/ai/departments/${id}/health`,
        PROJECT_HEALTH: (id) => `/api/ai/projects/${id}/health`,
        EXPLAIN_REPORT: (kind) => `/api/ai/reports/${kind}/explain`, // POST { from, to, refresh }
        BRIEF: "/api/ai/brief",                            // POST { path } - { title, text, suggestions }
        CHAT: "/api/ai/chat",                              // POST { question, history, path }
        SETTINGS: "/api/ai/settings",                      // GET / PUT - admin
    },
    PROCESSES: {
        DRAFT: "/api/processes/draft",                     // POST { description, current? } - admin
        TEMPLATES: "/api/processes/templates",             // GET; POST admin
        TEMPLATE: (id) => `/api/processes/templates/${id}`, // GET; PUT / DELETE admin
        START: (id) => `/api/processes/templates/${id}/start`, // { title, department }
        RUNS: "/api/processes/runs",                       // GET ?status=
        RUN: (id) => `/api/processes/runs/${id}`,
        CANCEL: (id) => `/api/processes/runs/${id}/cancel`,
        STEP: (taskId) => `/api/processes/steps/${taskId}`, // GET the step form; PUT { values }
    },
    SEARCH: "/api/search",                                 // ?q= tasks, projects, people, departments
    CALENDAR: "/api/calendar",                             // ?start=&end= tasks, project deadlines, projected repeats
    SAVED_FILTERS: {
        GET_ALL: "/api/saved-filters",
        CREATE: "/api/saved-filters",                      // { name, filters }
        DELETE: (id) => `/api/saved-filters/${id}`,
    },
    PROJECTS: {
        GET_ALL: "/api/projects",                          // Scoped list with dashboard stats
        CREATE: "/api/projects",                           // Admin / head
        GET_BY_ID: (id) => `/api/projects/${id}`,          // Project + stats + canManage
        UPDATE: (id) => `/api/projects/${id}`,             // Manager / creator / department head / admin
        DELETE: (id) => `/api/projects/${id}`,             // Admin only; tasks are kept
    },
    DEPARTMENTS: {
        GET_ALL: "/api/departments",                       // Admin: all · Head: own only
        CREATE: "/api/departments",                        // Admin only
        UPDATE: (id) => `/api/departments/${id}`,          // Admin only
        DELETE: (id) => `/api/departments/${id}`,          // Admin only
        GET_MEMBERS: (id) => `/api/departments/${id}/members`,
        ADD_MEMBER: (id) => `/api/departments/${id}/members`,            // { userId, head }
        REMOVE_MEMBER: (id, userId) => `/api/departments/${id}/members/${userId}`,
    },
    LEADS: {
        GET_ALL: "/api/leads",                             // Scoped: member=own, head=department, admin=all
        CREATE: "/api/leads",                              // Any signed-in user; owner defaults to self
        ASSIGNEES: "/api/leads/assignees",                 // Owner picker: Leads people the caller may assign to
        GET_PIPELINE: "/api/leads/pipeline",               // Per-stage counts + value, scoped
        GET_BY_ID: (id) => `/api/leads/${id}`,             // Lead + its tasks + history
        UPDATE: (id) => `/api/leads/${id}`,                // Fields only - stage is ignored here
        UPDATE_STAGE: (id) => `/api/leads/${id}/stage`,    // { stage, note, lostReason }
        PROPOSALS: (id) => `/api/leads/${id}/proposals`,  // POST multipart "files": image/PDF/DOCX/TXT
        LOG_OUTCOME: (id) => `/api/leads/${id}/outcome`,   // { taskId, outcome, note, nextFollowUp, nextTitle }
        DELETE: (id) => `/api/leads/${id}`,                // Admin only
    },
    NOTIFICATIONS: {
        GET_ALL: "/api/notifications",
        STREAM: "/api/notifications/stream", // Server-Sent Events live feed
        PREFERENCES: "/api/notifications/preferences", // GET / PUT per-event channel choices
        MARK_READ: (id) => `/api/notifications/${id}/read`,
        MARK_ALL_READ: "/api/notifications/read-all",
        DELETE: (id) => `/api/notifications/${id}`,
    },
    WHATSAPP: {
        ME: "/api/whatsapp/me",               // GET: { enabled, status, phone, qr }
        LINK: "/api/whatsapp/me/link",        // POST: start a session, QR follows on ME
        PAIR: "/api/whatsapp/me/pair",        // POST { phone } -> { code }
        UNLINK: "/api/whatsapp/me/unlink",    // POST
        ACCOUNTS: "/api/whatsapp/accounts",   // GET (admin) who has linked
        SEND: "/api/whatsapp/send",           // POST (admin) { text, userIds | departmentId | everyone }
    },
    PRODUCTS: {
        BASE: "/api/products",                             // GET tree (flat, with labels); POST { name, parent } admin
    },
    AUDIT: "/api/audit",                                   // Admin: security log, ?user&from&to&before
    EMAIL: {
        ME: "/api/email/me",                  // GET { companyMailbox, defaults, mailbox }; PUT { address, password, host?, port?, secure? } tests then saves; DELETE
        ACCOUNTS: "/api/email/accounts",      // GET (admin) { users: [{ _id, mailbox: connected|broken|null }] }
    },
    REPORTS: {
        PERFORMANCE: '/api/reports/performance', // Admin: team performance, ?from&to&tzOffset
        BASE: '/api/reports', // /:kind = tasks | employees | departments | projects | sales; ?from&to&productId&format=csv|xlsx
        EXPORT_TASKS: '/api/reports/export/tasks',
        EXPORT_USERS: '/api/reports/export/users'
    },
    IMAGE: {
        UPLOAD_IMAGE: '/api/auth/upload-image'
    },
    BRANDING: {
        INFO: '/api/branding',      // GET public: { companyName }
        LOGO: '/api/branding/logo', // GET public; PUT multipart "image" / DELETE admin-only
    },
    SETTINGS: {
        ALL: '/api/settings',                 // GET / PUT (admin): company name, mailbox, WhatsApp sender, reminders, alert defaults
        TEST_EMAIL: '/api/settings/test-email', // POST (admin): sends a test to the admin, straight away
    },
};
