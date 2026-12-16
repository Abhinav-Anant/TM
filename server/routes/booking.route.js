const express = require("express");
const router = express.Router();
const { protect } = require('../middleware/authMiddleware.js');
const { listBookings, approvalCount, createBooking, cancelBooking, approveBooking, rejectBooking } = require('../controller/booking.controller.js');

// Who may approve / cancel is decided per booking in the controller.
router.get('/', protect, listBookings);
router.get('/approval-count', protect, approvalCount);
router.post('/', protect, createBooking);
router.post('/:id/approve', protect, approveBooking);
router.post('/:id/reject', protect, rejectBooking);
router.post('/:id/cancel', protect, cancelBooking);

module.exports = router;
