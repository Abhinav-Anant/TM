const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/authMiddleware.js');
const { getSettings, putSettings, testEmail } = require('../controller/settings.controller.js');

router.get('/', protect, adminOnly, getSettings);
router.put('/', protect, adminOnly, putSettings);
router.post('/test-email', protect, adminOnly, testEmail);

module.exports = router;
