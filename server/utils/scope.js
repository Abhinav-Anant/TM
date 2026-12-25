/**
 * Who may see and touch what.
 *
 * Membership lives in one place only - `User.memberships`, where each entry
 * names a department and whether this user HEADS it. Headship is not derived
 * from `role`, because a head of one department may sit in another as an
 * ordinary rep and must not gain that team's records.
 *
 * Two independent gates live here. `scopeFor` narrows WHICH RECORDS come
 * back; `modulesFor` decides WHICH SCREENS exist at all. Neither widens the
 * other.
 */
const editions = require('../editions');
const User = require('../model/user.model.js');
const Department = require('../model/department.model.js');
const mongoose = require('mongoose');

/** Every module a department can grant. */
const MODULES = ['sales', 'leads'];

/** Screens that are on by default and that a department can hide (Department.hidden). */
const HIDEABLE = ['projects', 'createTask'];

const idStr = (value) => String(value?._id || value);

/** The departments this user leads. A plain member leads none. */
const headedDepartmentIds = (user) =>
    (user.memberships || []).filter((m) => m.head).map((m) => m.department);

/** Every user in any of these departments, heads included. */
const departmentMemberIds = async (departmentIds) => {
    const ids = (departmentIds || []).filter(Boolean);
    if (!ids.length) return [];
    const members = await User.find({ 'memberships.department': { $in: ids } }).select('_id').lean();
    return members.map((member) => member._id);
};

/**
 * Mongo filter narrowing a query to what `user` is allowed to see.
 *
 * `field` is the ownership field on the collection being queried - tasks use
 * `assignedTo` (an array), leads use `owner` (a single id). `$in` is correct
 * against both.
 *
 * One branch covers heads and members alike: you always see your own records,
 * plus everyone's in the departments you head. A member heads nothing, so this
 * collapses to themselves.
 */
const scopeFor = async (user, field = 'assignedTo') => {
    if (user.role === "admin") return {};
    const led = headedDepartmentIds(user);
    return { [field]: { $in: [user._id, ...await departmentMemberIds(led)] } };
};

/** May `user` open / comment on / update this task? */
const canAccessTask = async (user, task) => {
    if (user.role === "admin") return true;

    const assignees = (task.assignedTo || []).map(idStr);
    if (assignees.includes(idStr(user._id))) return true;
    // Asked to approve a process step: they have to be able to read what they are approving.
    if ((task.flow?.approvers || []).map(idStr).includes(idStr(user._id))) return true;

    const led = headedDepartmentIds(user);
    if (!led.length) return false;

    const memberIds = (await departmentMemberIds(led)).map(idStr);
    return assignees.some((assignee) => memberIds.includes(assignee));
};

/** May `user` assign work to *every* id in `userIds`? Limited to departments they head. */
const canAssignTo = async (user, userIds) => {
    if (user.role === "admin") return true;

    const led = headedDepartmentIds(user);
    if (!led.length) return false;

    const memberIds = (await departmentMemberIds(led)).map(idStr);
    return userIds.every((id) => memberIds.includes(idStr(id)));
};

/** Everyone who heads a department that any of `userIds` belongs to. */
const departmentHeadsOf = async (userIds) => {
    const users = await User.find({ _id: { $in: (userIds || []).map(idStr) } }).select('memberships').lean();
    const departments = [...new Set(
        users.flatMap((user) => (user.memberships || []).map((m) => idStr(m.department)))
    )];
    if (!departments.length) return [];

    // `head: true` matters: a head who is merely a rep in a department does not oversee it.
    const heads = await User.find({
        memberships: { $elemMatch: { department: { $in: departments }, head: true } },
    }).select('_id').lean();
    return heads.map((head) => head._id);
};

/**
 * May `user` sign off a task that needs review? An admin, the task's creator,
 * or the head of an assignee's department - but never someone approving work
 * only they were assigned.
 */
const canReview = async (user, task) => {
    if (user.role === "admin") return true;
    const me = idStr(user._id);
    // A process step is signed off by whoever its approval rules picked, not by creator or head.
    if (task.flow?.run) return (task.flow.approvers || []).map(idStr).includes(me);
    if ((task.createdBy || []).map(idStr).includes(me)) return true;

    const others = (task.assignedTo || []).map(idStr).filter((id) => id !== me);
    if (!others.length) return false;
    return (await departmentHeadsOf(others)).map(idStr).includes(me);
};

/**
 * Which screens this user may reach. The union across their departments -
 * being in Sales AND Marketing grants both sets.
 *
 * Admins are special-cased: they hold no memberships, so nothing would grant
 * them anything.
 */
// Departments grant the edition's modules (ISP: sales and leads); an edition may also give some to everyone.
const modulesFor = async (user) => {
    const edition = editions.current();
    if (user.role === "admin") return [...edition.modules, ...edition.always, ...HIDEABLE];

    const ids = (user.memberships || []).map((m) => m.department).filter(Boolean);
    if (!ids.length) return [...edition.always, ...HIDEABLE];

    const departments = await Department.find({ _id: { $in: ids } }).select('modules hidden').lean();
    const granted = departments.flatMap((department) => department.modules || []).filter((m) => edition.modules.includes(m));
    // Same union rule as grants: a screen stays if ANY of their departments shows it.
    const shown = HIDEABLE.filter((screen) => departments.some((department) => !(department.hidden || []).includes(screen)));
    return [...new Set([...edition.always, ...granted, ...shown])];
};

/**
 * Why `user` (a role plus, for an existing person, an _id) may not join
 * `departmentId`, or null if they may. Shared by adding someone to a department
 * and by creating a user straight into one, so the two can never disagree.
 */
const membershipError = async (user, departmentId, wantsHead) => {
    if (user.role === "admin") {
        return { status: 400, message: "Admins do not belong to a department" };
    }
    // Headship is a role-level privilege, so a member cannot be made head of
    // anything - otherwise adding a rep to a department would hand them
    // assign rights over the whole team.
    if (wantsHead && user.role !== "head") {
        return { status: 400, message: "Only a user with the head role can lead a department" };
    }
    // One head per department. Two people with assign rights over the same
    // team is the thing this prevents; one person heading TWO departments is
    // fine and deliberate.
    if (wantsHead) {
        const existingHead = await User.findOne({
            memberships: { $elemMatch: { department: departmentId, head: true } },
            ...(user._id && { _id: { $ne: user._id } }),
        });
        if (existingHead) {
            return { status: 409, message: `${existingHead.name} is already head of this department` };
        }
    }
    return null;
};

/**
 * Mongo filter on User: who `user` may hand a lead to. Admins: any active person.
 * Everyone else: active people in a department that grants Leads, plus (heads)
 * their own departments (even without Leads: a head may route work inside their team).
 */
const leadAssigneeFilter = async (user) => {
    const active = { active: { $ne: false } };
    if (user.role === "admin") return active;
    const leadsDepartments = await Department.find({ modules: 'leads' }).distinct('_id');
    return { ...active, 'memberships.department': { $in: [...leadsDepartments, ...headedDepartmentIds(user)] } };
};

/** May `user` make `targetId` the owner of a lead? */
const canAssignLeadTo = async (user, targetId) =>
    mongoose.isValidObjectId(targetId) && Boolean(await User.exists({ _id: targetId, ...await leadAssigneeFilter(user) }));

module.exports = {
    MODULES, HIDEABLE, departmentMemberIds, headedDepartmentIds,
    scopeFor, canAccessTask, canAssignTo, canAssignLeadTo, leadAssigneeFilter, modulesFor, idStr,
    departmentHeadsOf, canReview, membershipError,
};
