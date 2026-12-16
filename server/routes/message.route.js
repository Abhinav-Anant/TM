const express = require("express");
const router = express.Router();
const { protect } = require('../middleware/authMiddleware.js');
const {
    listThread, listRecipients, sendMessage, listPending, listWaiting, listMine, counts, acknowledge,
} = require('../controller/message.controller.js');

// Record access (task / lead scope, the Leads module) is checked per request in the controller.
router.get('/', protect, listThread);
router.post('/', protect, sendMessage);
router.get('/recipients', protect, listRecipients);
router.get('/pending', protect, listPending);
router.get('/waiting', protect, listWaiting);
router.get('/mine', protect, listMine);
router.get('/counts', protect, counts);
router.post('/:id/ack', protect, acknowledge);

module.exports = router;
