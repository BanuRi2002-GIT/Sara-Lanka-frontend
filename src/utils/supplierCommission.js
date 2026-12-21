// Supplier bill amounts. The backend keeps each sale's commission per kg
// (supplier code set to Q: Rs. per kg, S: % of the price) and stores what the
// supplier gets (SupplierTotal) with it already taken off. The bill shows the
// sale value at the selling price, then the commission, then what is paid.
const toNum = (v) => parseFloat(v) || 0;
const round2 = (n) => Math.round(n * 100) / 100;

/** Sale value of a line: weight x selling price. */
export const saleGross = (record) => round2(toNum(record.weight) * toNum(record.price_per_kg));

/** Commission taken from a line: its sale value minus what the supplier gets. */
export const saleCommission = (record) => Math.max(0, round2(saleGross(record) - toNum(record.SupplierTotal)));
