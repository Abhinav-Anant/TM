const express = require("express");
const router = express.Router();
const { protect, adminOnly } = require('../middleware/authMiddleware.js');
const { getMyMailbox, saveMyMailbox, disconnectMyMailbox, listMailboxes } = require('../controller/email.controller.js');

router.get('/me', protect, getMyMailbox);
router.put('/me', protect, saveMyMailbox);
router.delete('/me', protect, disconnectMyMailbox);
router.get('/accounts', protect, adminOnly, listMailboxes);

module.exports = router;
