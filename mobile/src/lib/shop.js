// Plain helpers for the jewellery screens, kept free of React Native so they can be tested with Node.

export const hasShop = (user) => Boolean(user?.modules?.includes('jewellery'));
/** A scanned or typed tag, the way the server stores it. */
export const tagFromScan = (data) => String(data || '').trim().toUpperCase();

/** Indian grouping (12,34,567), written out because not every phone's JavaScript has it. */
const indian = (n, digits) => {
    const [whole, part] = Math.abs(Number(n) || 0).toFixed(digits).split('.');
    const head = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    const fraction = (part || '').replace(/0+$/, '');
    return `${Number(n) < 0 ? '-' : ''}${head ? `${head},` : ''}${whole.slice(-3)}${fraction ? `.${fraction}` : ''}`;
};
export const rupees = (n) => `₹${indian(n, 2)}`;
export const grams = (n) => `${indian(n, 3)} g`;

export const matchCustomers = (customers, words) => {
    const q = String(words || '').trim().toLowerCase();
    if (!q) return [];
    return (customers || []).filter((c) => c.name.toLowerCase().includes(q) || c.phone?.includes(q)).slice(0, 8);
};

export const billBody = ({ customer, pieces, discount, paid, mode, pan }) => ({
    customer, items: pieces.map((p) => p._id), discount: Number(discount) || 0, pan: String(pan || '').trim() || undefined,
    payments: Number(paid) > 0 ? [{ mode, amount: Number(paid) }] : [],
});
