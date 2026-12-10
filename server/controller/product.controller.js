const mongoose = require('mongoose');
const Product = require('../model/product.model.js');
const Lead = require('../model/lead.model.js');

const fail = (res, error) => res.status(500).json({ message: "Server error", error: error.message });
const SEPARATOR = " › ";

/** "Internet › Fibre" for a root-first list of ids, from a Map of id -> product. */
const labelFor = (ids, byId) => ids.map((id) => byId.get(String(id))?.name).filter(Boolean).join(SEPARATOR);

/**
 * What a lead stores for a product choice: { product: label, productIds: root-first path }.
 * Takes a productId (any level of the tree) or, for older clients, a top-level product name.
 * Returns null for a productId that does not exist, or a product name not in the catalogue.
 */
const resolveProduct = async ({ productId, product }) => {
    if (productId) {
        if (!mongoose.isValidObjectId(productId)) return null;
        const path = [];
        let node = await Product.findById(productId).lean();
        if (!node) return null;
        // depth is capped at 5, so this is at most five reads.
        while (node) {
            path.unshift(node);
            node = node.parent ? await Product.findById(node.parent).lean() : null;
        }
        return { product: path.map((p) => p.name).join(SEPARATOR), productIds: path.map((p) => p._id) };
    }
    const name = String(product || 'Other').trim() || 'Other';
    const root = await Product.findOne({ parent: null, name }).collation({ locale: 'en', strength: 2 }).lean();
    if (root) return { product: root.name, productIds: [root._id] };
    // Not in the catalogue: refused, unless it is the default and an admin has since removed "Other".
    return name === 'Other' && !product ? { product: name, productIds: [] } : null;
};

/**
 * First boot seeds the starting catalogue; leads saved before the catalogue existed get their
 * product linked by name. Both steps are idempotent, so this runs on every boot.
 */
const ensureCatalogue = async () => {
    if (!await Product.estimatedDocumentCount()) {
        await Product.insertMany(Lead.PRODUCTS.map((name) => ({ name, depth: 1 })), { ordered: false }).catch(() => {});
    }
    const roots = await Product.find({ parent: null }).lean();
    await Promise.all(roots.map((root) => Lead.updateMany(
        { product: root.name, $or: [{ productIds: { $exists: false } }, { productIds: { $size: 0 } }] },
        { $set: { productIds: [root._id] } },
    )));
};

// GET /api/products - the whole tree, flat. Each node carries its path label for pickers and filters.
const listProducts = async (req, res) => {
    try {
        const products = await Product.find().sort({ depth: 1, name: 1 }).lean();
        const byId = new Map(products.map((p) => [String(p._id), p]));
        const pathOf = (p) => (p.parent && byId.has(String(p.parent)) ? [...pathOf(byId.get(String(p.parent))), p._id] : [p._id]);
        res.json({
            maxDepth: Product.MAX_DEPTH,
            products: products.map((p) => ({ ...p, label: labelFor(pathOf(p), byId) })),
        });
    } catch (error) { fail(res, error); }
};

// POST /api/products { name, parent? } - admin only (route-gated).
const createProduct = async (req, res) => {
    try {
        const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
        if (!name) return res.status(400).json({ message: "Name is required" });
        if (name.length > 80) return res.status(400).json({ message: "Keep the name under 80 characters" });

        let depth = 1;
        const parent = req.body.parent || null;
        if (parent) {
            const up = mongoose.isValidObjectId(parent) && await Product.findById(parent).lean();
            if (!up) return res.status(400).json({ message: "Parent product not found" });
            if (up.depth >= Product.MAX_DEPTH) return res.status(400).json({ message: `Products go at most ${Product.MAX_DEPTH} levels deep` });
            depth = up.depth + 1;
        }
        const product = await Product.create({ name, parent, depth });
        res.status(201).json({ product });
    } catch (error) {
        if (error.code === 11000) return res.status(400).json({ message: "That name is already used at this level" });
        fail(res, error);
    }
};

// PUT /api/products/:id { name } - admin only. Leads' stored labels follow the rename.
const renameProduct = async (req, res) => {
    try {
        const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
        if (!name || name.length > 80) return res.status(400).json({ message: "Name is required (under 80 characters)" });
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Product not found" });
        const product = await Product.findByIdAndUpdate(req.params.id, { name }, { new: true });
        if (!product) return res.status(404).json({ message: "Product not found" });

        const byId = new Map((await Product.find().lean()).map((p) => [String(p._id), p]));
        const leads = await Lead.find({ productIds: product._id }).select("productIds").lean();
        if (leads.length) {
            await Lead.bulkWrite(leads.map((l) => ({ updateOne: { filter: { _id: l._id }, update: { $set: { product: labelFor(l.productIds, byId) } } } })));
        }
        res.json({ product });
    } catch (error) {
        if (error.code === 11000) return res.status(400).json({ message: "That name is already used at this level" });
        fail(res, error);
    }
};

// DELETE /api/products/:id - admin only. Refused while it has sub-products or leads, so no lead loses its product.
const deleteProduct = async (req, res) => {
    try {
        if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: "Product not found" });
        if (await Product.exists({ parent: req.params.id })) return res.status(400).json({ message: "Delete its sub-products first" });
        if (await Lead.exists({ productIds: req.params.id })) return res.status(400).json({ message: "Leads use this product, so it cannot be deleted" });
        const product = await Product.findByIdAndDelete(req.params.id);
        if (!product) return res.status(404).json({ message: "Product not found" });
        res.json({ message: "Product deleted" });
    } catch (error) { fail(res, error); }
};

module.exports = { listProducts, createProduct, renameProduct, deleteProduct, resolveProduct, ensureCatalogue };
