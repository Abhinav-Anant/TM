const express = require('express');
const router = express.Router();
const { protect, adminOnly, allowRoles } = require('../middleware/authMiddleware.js');
const {
    getBriefing, getDepartmentHealth, getProjectHealth, explainReport, getStatus, getSettings, putSettings,
    getPageBrief, postChat,
} = require('../controller/ai.controller.js');

// AI is for management only: admins and heads. Each endpoint keeps to the caller's own scope.
const managers = [protect, allowRoles('admin', 'head')];

router.get('/status', ...managers, getStatus);
router.get('/briefing', ...managers, getBriefing);
router.get('/departments/:id/health', ...managers, getDepartmentHealth);
router.get('/projects/:id/health', ...managers, getProjectHealth);
router.post('/reports/:kind/explain', ...managers, explainReport);
router.post('/brief', ...managers, getPageBrief);
router.post('/chat', ...managers, postChat);
router.get('/settings', protect, adminOnly, getSettings);
router.put('/settings', protect, adminOnly, putSettings);

module.exports = router;
