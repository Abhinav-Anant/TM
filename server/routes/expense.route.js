const express = require("express");
const router = express.Router();
const { protect } = require('../middleware/authMiddleware.js');
const { receiptUpload } = require('../middleware/uploadMiddleware.js');
const ctl = require('../controller/expense.controller.js');

// Who may see, decide or pay is decided per claim in the controller.
router.get('/', protect, ctl.listExpenses);
router.get('/approval-count', protect, ctl.approvalCount);
router.get('/options', protect, ctl.getOptions);
router.post('/upload', protect, receiptUpload.array('files', 5), ctl.uploadReceipts);
router.post('/', protect, ctl.createExpense);
router.post('/:id/approve', protect, ctl.approveExpense);
router.post('/:id/reject', protect, ctl.rejectExpense);
router.post('/:id/withdraw', protect, ctl.withdrawExpense);
router.post('/:id/pay', protect, ctl.payExpense);

module.exports = router;
