const mongoose = require("mongoose");
const dotenv = require('dotenv');
dotenv.config();

// No database means every request would 500: exit so the process manager restarts
// (or the deploy fails loudly) instead of serving a broken app.
const connection = mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log("DB Connected"))
    .catch((err) => {
        console.error("Database connection failed:", err.message);
        process.exit(1);
    });


module.exports = connection;
