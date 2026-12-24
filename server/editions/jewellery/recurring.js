/**
 * A shop's repeating chores (count the trays, open the safe) must appear again even when yesterday's was never ticked.
 * The core only spawns the next copy on completion; this also spawns it once the day has passed.
 */
const Task = require("../../model/task.model.js");
const { spawnNext } = require("../../controller/task.controller.js");
const { today } = require("./input.js");

const spawnMissed = async () => {
    const missed = await Task.find({ recurrence: { $nin: [null, "none"] }, nextTask: null, status: { $ne: "Cancelled" },
        dueDate: { $lt: new Date(`${today()}T00:00:00+05:30`) } }).sort({ dueDate: -1 }).limit(200);
    let made = 0;
    for (const task of missed) if (await spawnNext(task)) made += 1;
    return made;
};
module.exports = { spawnMissed };
