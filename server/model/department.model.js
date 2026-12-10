const mongoose = require('mongoose');

const departmentSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true, trim: true },
    // Which screens membership of this department grants. Empty by default:
    // a department grants nothing until an admin ticks a box.
    modules: [{ type: String, enum: ['sales', 'leads'] }],
    // The opposite way round: screens everyone sees unless their department hides them.
    hidden: [{ type: String, enum: ['projects', 'createTask'] }],
},
{
    timestamps: true
});

const Department = mongoose.model("Department", departmentSchema);

module.exports = Department;
