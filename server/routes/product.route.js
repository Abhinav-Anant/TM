const express = require("express");
const router = express.Router();
const { protect, adminOnly } = require('../middleware/authMiddleware.js');
const { listProducts, createProduct, renameProduct, deleteProduct } = require('../controller/product.controller.js');

// Everyone may read the catalogue (lead forms, report filters); only admins change it.
router.get('/', protect, listProducts);
router.post('/', protect, adminOnly, createProduct);
router.put('/:id', protect, adminOnly, renameProduct);
router.delete('/:id', protect, adminOnly, deleteProduct);

module.exports = router;
