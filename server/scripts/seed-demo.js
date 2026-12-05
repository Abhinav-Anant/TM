/**
 * Seeds a demo organisation for showing the app to management, and removes it again.
 *
 *   node server/scripts/seed-demo.js           # create
 *   node server/scripts/seed-demo.js --clean   # remove every trace
 *
 * Two deliberate choices worth knowing before you run it:
 *
 * 1. Every demo person carries the SAME phone number - yours, from DEMO_PHONE.
 *    Invented Indian mobile numbers belong to real people, and with WhatsApp
 *    notifications live a demo would fire real messages at strangers from the
 *    linked account. That is both a nuisance and the fastest way to get the
 *    number banned. Sharing one number you control keeps the demo honest and
 *    lands every alert on a handset you can hold up in the room.
 *
 * 2. Seeding writes through the models, not the controllers, so it sends NOTHING.
 *    Notifications live in the controllers, so the seed is silent and only the
 *    actions you take during the demo will buzz your phone. That is what you
 *    want: no message storm at setup, a live one on stage.
 *
 * Everything created is tagged by the DEMO_DOMAIN email suffix, so --clean is an
 * exact removal rather than a guess. It never touches a user outside that domain.
 */
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const User = require('../model/user.model.js');
const Department = require('../model/department.model.js');
const Task = require('../model/task.model.js');
const Project = require('../model/project.model.js');
const Lead = require('../model/lead.model.js');
const { normalizePhone } = require('../utils/phone.js');

const DEMO_DOMAIN = 'demo.leoprime.in';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo1234';
const DEMO_PHONE = process.env.DEMO_PHONE || '919468970009';

// Deliberately NOT "Sales" / "Marketing" / "Technical" / "Accounts": those already
// exist in production with real people in them. Reusing a real department would put
// a demo head in charge of it (the app allows one head per department) and --clean
// would then delete it out from under those real users. Distinct names keep the demo
// hermetic and make removal exact. Rename them in the UI afterwards if you like.
const PEOPLE = [
    { name: 'Priya Raghavan', role: 'head',   department: 'Field Sales' },
    { name: 'Arjun Mehta',    role: 'member', department: 'Field Sales' },
    { name: 'Neha Kulkarni',  role: 'member', department: 'Field Sales' },
    { name: 'Vikram Shah',    role: 'head',   department: 'Product Engineering' },
    { name: 'Ananya Rao',     role: 'member', department: 'Product Engineering' },
    { name: 'Rohit Desai',    role: 'member', department: 'Product Engineering' },
    { name: 'Farah Qureshi',  role: 'head',   department: 'Support Operations' },
    { name: 'Sameer Joshi',   role: 'member', department: 'Support Operations' },
];

const DEPARTMENTS = ['Field Sales', 'Product Engineering', 'Support Operations'];

// Spread across statuses, priorities and dates so the dashboards, the 30-day
// trend chart and the analytics page all have something to draw.
// The manager is the department head; members are everyone in that department.
const PROJECTS = [
    { name: 'Enterprise Renewals Q4', dept: 'Field Sales', status: 'Active', priority: 'High', start: -20, due: 25, tags: ['renewals'],
      description: 'Renew every enterprise contract expiring before March, with upsell where it fits.' },
    { name: 'Notification Platform v2', dept: 'Product Engineering', status: 'Active', priority: 'Urgent', start: -30, due: 14, tags: ['platform'],
      description: 'Move alerts onto the job queue and add WhatsApp and push channels.' },
    { name: 'Customer Portal Redesign', dept: 'Product Engineering', status: 'Planning', priority: 'Medium', start: 7, due: 60, tags: ['ux'],
      description: 'New self-service portal for ticket tracking and invoices.' },
    { name: 'Office Move to Whitefield', dept: 'Support Operations', status: 'On Hold', priority: 'Medium', start: -10, due: 45, tags: ['facilities'],
      description: 'Waiting on the landlord to confirm the handover date.' },
    { name: 'Vendor Consolidation', dept: 'Support Operations', status: 'Completed', priority: 'Low', start: -60, due: -5, tags: ['finance'],
      description: 'Cut the vendor list from 40 to 15 and renegotiate terms.' },
];

// due is days from today: negative + open status = overdue, which the dashboards highlight.
const TASKS = [
    { title: 'Close the Q3 renewal with Vantage Retail', dept: 'Field Sales', owner: 'Arjun Mehta', status: 'In Progress', priority: 'High', due: 3, category: 'Sales', project: 'Enterprise Renewals Q4' },
    { title: 'Prepare pricing sheet for enterprise tier', dept: 'Field Sales', owner: 'Neha Kulkarni', status: 'To Do', priority: 'Medium', due: 6, category: 'Sales', project: 'Enterprise Renewals Q4' },
    { title: 'Follow up on 12 inbound leads from the expo', dept: 'Field Sales', owner: 'Arjun Mehta', status: 'Completed', priority: 'Medium', due: -4, category: 'Sales' },
    { title: 'Draft the renewal deck for management review', dept: 'Field Sales', owner: 'Neha Kulkarni', status: 'In Review', priority: 'Low', due: 9, category: 'Sales', project: 'Enterprise Renewals Q4' },
    { title: 'Send revised quote to Kaveri Hospitals', dept: 'Field Sales', owner: 'Neha Kulkarni', status: 'To Do', priority: 'Urgent', due: -2, category: 'Sales' },
    { title: 'Weekly pipeline review', dept: 'Field Sales', owner: 'Priya Raghavan', status: 'To Do', priority: 'Medium', due: 2, category: 'Sales', recurrence: 'weekly' },

    { title: 'Ship the notification service to production', dept: 'Product Engineering', owner: 'Ananya Rao', status: 'Completed', priority: 'High', due: -1, category: 'Development', project: 'Notification Platform v2' },
    { title: 'Migrate the reporting job off the nightly cron', dept: 'Product Engineering', owner: 'Rohit Desai', status: 'In Progress', priority: 'High', due: 2, category: 'Development', project: 'Notification Platform v2' },
    { title: 'Add rate limiting to the public API', dept: 'Product Engineering', owner: 'Ananya Rao', status: 'Blocked', priority: 'Medium', due: 8, category: 'Development' },
    { title: 'Clear the dependency audit warnings', dept: 'Product Engineering', owner: 'Rohit Desai', status: 'To Do', priority: 'Low', due: 14, category: 'Development' },
    { title: 'Write the runbook for the new gateway', dept: 'Product Engineering', owner: 'Ananya Rao', status: 'In Progress', priority: 'Medium', due: 5, category: 'Documentation', project: 'Notification Platform v2' },
    { title: 'Fix push tokens not refreshing on Android', dept: 'Product Engineering', owner: 'Rohit Desai', status: 'In Progress', priority: 'Urgent', due: -1, category: 'Bug', project: 'Notification Platform v2' },
    { title: 'Wireframes for the portal dashboard', dept: 'Product Engineering', owner: 'Ananya Rao', status: 'To Do', priority: 'Medium', due: 18, category: 'Design', project: 'Customer Portal Redesign' },

    { title: 'Renew the office insurance policy', dept: 'Support Operations', owner: 'Sameer Joshi', status: 'To Do', priority: 'High', due: 4, category: 'Operations' },
    { title: 'Onboard the two new joiners for Monday', dept: 'Support Operations', owner: 'Sameer Joshi', status: 'In Progress', priority: 'Medium', due: 1, category: 'Operations' },
    { title: 'Reconcile the Q2 vendor invoices', dept: 'Support Operations', owner: 'Sameer Joshi', status: 'Completed', priority: 'Low', due: -7, category: 'Operations', project: 'Vendor Consolidation' },
    { title: 'Get three quotes for movers', dept: 'Support Operations', owner: 'Sameer Joshi', status: 'Cancelled', priority: 'Low', due: -3, category: 'Operations', project: 'Office Move to Whitefield' },
    { title: 'Monthly AMC visit for the UPS', dept: 'Support Operations', owner: 'Farah Qureshi', status: 'To Do', priority: 'Medium', due: -5, category: 'Operations', recurrence: 'monthly' },
];

const CHECKLISTS = {
    'To Do': [['Gather requirements', false], ['Confirm scope with the head', false], ['Schedule the work', false]],
    'In Progress': [['Gather requirements', true], ['Confirm scope with the head', true], ['Deliver first draft', false]],
    Blocked: [['Gather requirements', true], ['Waiting on dependency', false], ['Deliver first draft', false]],
    'In Review': [['Gather requirements', true], ['Deliver first draft', true], ['Sign off', false]],
    Completed: [['Gather requirements', true], ['Deliver first draft', true], ['Sign off', true]],
    Cancelled: [['Gather requirements', true], ['Deliver first draft', false]],
};

// Spread across every stage so the pipeline board and the sales dashboard fill up.
// Leads carry DEMO_PHONE too, for the same reason people do (see the header).
const LEADS = [
    { company: 'Vantage Retail', contact: 'Rakesh Iyer', owner: 'Arjun Mehta', stage: 'Negotiation', product: 'SD-WAN', source: 'Existing Customer', value: 1850000, age: 40 },
    { company: 'Kaveri Hospitals', contact: 'Dr. Meera Nair', owner: 'Neha Kulkarni', stage: 'Proposal', product: 'Firewall', source: 'Referral', value: 920000, age: 25 },
    { company: 'Sunrise Logistics', contact: 'Imran Khan', owner: 'Arjun Mehta', stage: 'Demo', product: 'Cloud', source: 'Website', value: 640000, age: 18 },
    { company: 'Greenleaf Schools', contact: 'Lata Menon', owner: 'Neha Kulkarni', stage: 'Qualified', product: 'Hotspot', source: 'Google', value: 310000, age: 12 },
    { company: 'Orbit Textiles', contact: 'Harish Patel', owner: 'Arjun Mehta', stage: 'Contacted', product: 'Internet', source: 'Inbound Call', value: 180000, age: 6 },
    { company: 'BlueBay Hotels', contact: 'Sonia D\'Souza', owner: 'Priya Raghavan', stage: 'New', product: 'CCTV', source: 'WhatsApp', value: 450000, age: 2 },
    { company: 'Nimbus Fintech', contact: 'Karan Malhotra', owner: 'Priya Raghavan', stage: 'Won', product: 'VPS', source: 'Partner', value: 1200000, age: 55 },
    { company: 'Metro Pharma', contact: 'Asha Verma', owner: 'Neha Kulkarni', stage: 'Won', product: 'LeoPrime', source: 'Salesperson', value: 760000, age: 35 },
    { company: 'Crestline Builders', contact: 'Gopal Rao', owner: 'Arjun Mehta', stage: 'Lost', product: 'Firewall', source: 'Facebook', value: 280000, age: 30, lostReason: 'Went with a cheaper local vendor' },
];

const COMMENTS = [
    'Spoke to the client this morning, they want a revised timeline.',
    'Draft is in the shared folder, please take a look.',
    'Blocked until finance signs off on the budget.',
];

const emailFor = (name) => `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@${DEMO_DOMAIN}`;
const daysOut = (n) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(17, 0, 0, 0); return d; };

const connect = async () => {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error('MONGO_URI is not set - run this from the app directory so .env is picked up');
    await mongoose.connect(uri);
};

const clean = async () => {
    const demoUsers = await User.find({ email: new RegExp(`@${DEMO_DOMAIN.replace(/\./g, '\\.')}$`) }).select('_id');
    const ids = demoUsers.map((u) => u._id);

    // Remove tasks that involve a demo person at all, from either side, so a task
    // an admin assigned to a demo member does not survive as an orphan.
    const tasks = await Task.deleteMany({ $or: [{ assignedTo: { $in: ids } }, { createdBy: { $in: ids } }] });
    const projects = await Project.deleteMany({ createdBy: { $in: ids } });
    const leads = await Lead.deleteMany({ owner: { $in: ids } });
    const notifications = await mongoose.connection.collection('notifications').deleteMany({ user: { $in: ids } });
    const users = await User.deleteMany({ _id: { $in: ids } });

    // Only remove a demo department once nothing real is left pointing at it.
    // Deleting by name alone would take a live department with real members in it
    // if anyone ever creates one under these names.
    let removedDepartments = 0;
    const kept = [];
    for (const name of DEPARTMENTS) {
        const dept = await Department.findOne({ name });
        if (!dept) continue;
        const remaining = await User.countDocuments({ 'memberships.department': dept._id });
        if (remaining === 0) {
            await Department.deleteOne({ _id: dept._id });
            removedDepartments += 1;
        } else {
            kept.push(`${name} (${remaining} user${remaining === 1 ? '' : 's'} still in it)`);
        }
    }

    console.log(`Removed ${users.deletedCount} demo users, ${tasks.deletedCount} tasks, ` +
        `${projects.deletedCount} projects, ${leads.deletedCount} leads, ` +
        `${notifications.deletedCount} notifications, ${removedDepartments} departments.`);
    if (kept.length) console.log(`Kept, because real people are in them: ${kept.join(', ')}`);
};

const seed = async () => {
    const phone = normalizePhone(DEMO_PHONE);
    if (!phone) throw new Error(`DEMO_PHONE "${DEMO_PHONE}" is not a usable number`);

    const departments = {};
    for (const name of DEPARTMENTS) {
        // Upsert: the admin may already have created a department by this name,
        // and a duplicate would violate the unique index.
        departments[name] = await Department.findOneAndUpdate(
            { name },
            { $setOnInsert: { name }, ...(name === 'Field Sales' && { $addToSet: { modules: { $each: ['sales', 'leads'] } } }) },
            { upsert: true, new: true }
        );
    }

    const hashed = await bcrypt.hash(DEMO_PASSWORD, 10);
    const people = {};
    for (const person of PEOPLE) {
        const email = emailFor(person.name);
        people[person.name] = await User.findOneAndUpdate(
            { email },
            {
                name: person.name,
                email,
                password: hashed,
                role: person.role,
                phone,
                memberships: [{
                    department: departments[person.department]._id,
                    head: person.role === 'head',
                }],
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
    }

    const headOf = (dept) => people[PEOPLE.find((p) => p.role === 'head' && p.department === dept).name];
    const membersOf = (dept) => PEOPLE.filter((p) => p.department === dept).map((p) => people[p.name]._id);

    const projects = {};
    for (const spec of PROJECTS) {
        const head = headOf(spec.dept);
        projects[spec.name] = await Project.findOneAndUpdate(
            { name: spec.name, createdBy: head._id },
            {
                name: spec.name,
                description: spec.description,
                manager: head._id,
                department: departments[spec.dept]._id,
                members: membersOf(spec.dept),
                startDate: daysOut(spec.start),
                dueDate: daysOut(spec.due),
                status: spec.status,
                priority: spec.priority,
                tags: spec.tags,
                createdBy: head._id,
            },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );
    }

    let created = 0;
    for (const [i, spec] of TASKS.entries()) {
        const owner = people[spec.owner];
        const assigner = headOf(spec.dept);

        const existing = await Task.findOne({ title: spec.title, createdBy: assigner._id });
        if (existing) continue;

        const checklist = CHECKLISTS[spec.status].map(([text, completed]) => ({ text, completed }));
        const done = checklist.filter((item) => item.completed).length;
        const created_at = daysOut(spec.due - 10);

        await Task.create({
            title: spec.title,
            description: `Demo task for the ${spec.dept} department.`,
            category: spec.category,
            priority: spec.priority,
            status: spec.status,
            project: spec.project ? projects[spec.project]._id : null,
            department: departments[spec.dept]._id,
            startDate: created_at,
            dueDate: daysOut(spec.due),
            recurrence: spec.recurrence || 'none',
            estimatedMinutes: 120 + (i % 4) * 60,
            actualMinutes: spec.status === 'To Do' ? 0 : 45 + (i % 5) * 30,
            assignedTo: [owner._id],
            createdBy: [assigner._id],
            watchers: assigner._id.equals(owner._id) ? [] : [assigner._id],
            todoChecklist: checklist,
            subtasks: [
                { title: 'Prepare', assignee: owner._id, status: done ? 'Completed' : 'To Do', dueDate: daysOut(spec.due - 2) },
                { title: 'Review with head', assignee: assigner._id, status: spec.status === 'Completed' ? 'Completed' : 'To Do', dueDate: daysOut(spec.due) },
            ],
            // Every third task gets a short thread so the comments panel isn't empty.
            comments: i % 3 === 0 ? [
                { user: assigner._id, text: COMMENTS[i % COMMENTS.length] },
                { user: owner._id, text: 'Noted, on it.' },
            ] : [],
            activity: [{ user: assigner._id, type: 'created', text: `${assigner.name} created this task`, at: created_at }],
            progress: Math.round((done / checklist.length) * 100),
            completedAt: spec.status === 'Completed' ? daysOut(spec.due) : null,
        });
        created += 1;
    }

    let leadsCreated = 0;
    for (const spec of LEADS) {
        const owner = people[spec.owner];
        if (await Lead.exists({ company: spec.company, owner: owner._id })) continue;
        const closed = spec.stage === 'Won' || spec.stage === 'Lost';
        const lead = await Lead.create({
            company: spec.company,
            contactName: spec.contact,
            phone,
            email: `${spec.contact.toLowerCase().replace(/[^a-z]+/g, '.')}@example.com`,
            source: spec.source,
            product: spec.product,
            value: spec.value,
            stage: spec.stage,
            owner: owner._id,
            lostReason: spec.lostReason || null,
            closedAt: closed ? daysOut(-Math.floor(spec.age / 3)) : null,
            history: [
                { by: owner._id, text: `Lead created from ${spec.source}`, at: daysOut(-spec.age) },
                ...(spec.stage === 'New' ? [] : [{ by: owner._id, text: `Moved to ${spec.stage}`, at: daysOut(-Math.floor(spec.age / 3)) }]),
            ],
        });
        // Open leads get a follow-up task, so the lead <-> task link is visible.
        if (!closed) {
            await Task.create({
                title: `Follow up with ${spec.company}`,
                description: `Next step on the ${spec.product} deal with ${spec.contact}.`,
                category: 'Sales',
                priority: spec.value > 800000 ? 'High' : 'Medium',
                department: departments['Field Sales']._id,
                dueDate: daysOut(leadsCreated % 4),
                assignedTo: [owner._id],
                createdBy: [owner._id],
                lead: lead._id,
            });
            created += 1;
        }
        leadsCreated += 1;
    }

    console.log(`\nDemo organisation ready.\n`);
    console.log(`  Departments : ${DEPARTMENTS.join(', ')}`);
    console.log(`  People      : ${PEOPLE.length} (3 heads, 5 members)`);
    console.log(`  Projects    : ${PROJECTS.length}`);
    console.log(`  Tasks       : ${created} created`);
    console.log(`  Leads       : ${leadsCreated} created`);
    console.log(`  Password    : ${DEMO_PASSWORD}  (same for everyone)`);
    console.log(`  WhatsApp    : all of them -> ${phone}`);
    console.log(`\n  Sign in as any of:`);
    for (const p of PEOPLE) console.log(`    ${p.role.padEnd(6)} ${emailFor(p.name).padEnd(34)} ${p.department}`);
    console.log(`\n  Remove it all again with:  node server/scripts/seed-demo.js --clean\n`);
};

(async () => {
    try {
        await connect();
        if (process.argv.includes('--clean')) await clean();
        else await seed();
    } catch (error) {
        console.error('Seed failed:', error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
})();
