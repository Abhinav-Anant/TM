const express = require("express");
const router = express.Router();
const { protect, adminOnly, allowRoles } = require('../middleware/authMiddleware.js');
const p = require('../controller/process.controller.js');

const managers = allowRoles("admin", "head");

router.post('/draft', protect, adminOnly, p.draftTemplate);
router.get('/templates', protect, managers, p.listTemplates);
router.get('/templates/:id', protect, managers, p.getTemplate);
router.post('/templates', protect, adminOnly, p.saveTemplate);
router.put('/templates/:id', protect, adminOnly, p.saveTemplate);
router.delete('/templates/:id', protect, adminOnly, p.deleteTemplate);
router.post('/templates/:id/start', protect, managers, p.start);
router.get('/runs', protect, managers, p.listRuns);
// Open to anyone taking part; the controller checks.
router.get('/runs/:id', protect, p.getRun);
router.post('/runs/:id/cancel', protect, p.cancel);
router.get('/steps/:taskId', protect, p.getStep);
router.put('/steps/:taskId', protect, p.saveStep);

module.exports = router;
