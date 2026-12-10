const mongoose = require('mongoose');

// Admin-managed product catalogue: a tree up to MAX_DEPTH levels (product → sub-product → ...).
const MAX_DEPTH = 5;

const productSchema = new mongoose.Schema({
    name: { type: String, required: true, trim: true, maxlength: 80 },
    parent: { type: mongoose.Schema.Types.ObjectId, ref: "Product", default: null },
    depth: { type: Number, required: true, min: 1, max: MAX_DEPTH },
}, { timestamps: true });

// No two siblings share a name.
productSchema.index({ parent: 1, name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

const Product = mongoose.model("Product", productSchema);
Product.MAX_DEPTH = MAX_DEPTH;

module.exports = Product;
