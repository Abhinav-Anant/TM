const express = require("express");
const router = express.Router();
const { protect, adminOnly } = require('../middleware/authMiddleware.js');
const { getAuditLog } = require('../controller/audit.controller.js');

router.get('/', protect, adminOnly, getAuditLog);

module.exports = router;
