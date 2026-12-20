const express = require("express");
const router = express.Router();
const { protect, adminOnly } = require('../middleware/authMiddleware.js');
const { upload } = require('../middleware/uploadMiddleware.js');
const { getLogo, setLogo } = require('../controller/file.controller.js');
const { getBranding } = require('../controller/settings.controller.js');

router.get('/', getBranding);

router.get('/logo', getLogo);
router.put('/logo', protect, adminOnly, upload.single('image'), setLogo);
router.delete('/logo', protect, adminOnly, setLogo);

module.exports = router;
