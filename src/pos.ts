export type PosProduct = { id: string; name: string; reference?: string; barcode?: string; salePrice: number; stock?: number; trackStock?: boolean };
export type PosLine = { productId: string; name: string; quantity: number; unitPrice: number; discount: number };
export type PosCart = { customerId?: string; lines: PosLine[]; globalDiscount: number; paymentMethod: "cash" | "card" | "transfer" | "credit"; paidAmount: number };
export type ParkedSale = {
  id: number;
  savedAt: number;
  warehouseId: string;
  cart: PosCart;
  bankAccountId?: string;
  creditPaymentMethod?: Exclude<PosCart["paymentMethod"], "credit">;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

function isPaymentMethod(value: unknown): value is PosCart["paymentMethod"] {
  return value === "cash" || value === "card" || value === "transfer" || value === "credit";
}

function isParkableCart(value: unknown): value is PosCart {
  if (!isRecord(value) || !Array.isArray(value.lines) || !value.lines.length ||
      !isNonNegativeNumber(value.globalDiscount) || !isNonNegativeNumber(value.paidAmount) ||
      !isPaymentMethod(value.paymentMethod) ||
      (value.customerId !== undefined && !isNonEmptyString(value.customerId))) return false;

  const productIds = new Set<string>();
  let subtotal = 0;
  for (const line of value.lines) {
    if (!isRecord(line) || !isNonEmptyString(line.productId) || !isNonEmptyString(line.name) ||
        !isPositiveInteger(line.quantity) || !isNonNegativeNumber(line.unitPrice) ||
        !isNonNegativeNumber(line.discount) || line.discount > line.quantity * line.unitPrice ||
        productIds.has(line.productId)) return false;
    subtotal += line.quantity * line.unitPrice - line.discount;
    if (!Number.isFinite(subtotal)) return false;
    productIds.add(line.productId);
  }
  return true;
}

export function normalizeParkedSales(input: unknown): ParkedSale[] {
  if (!Array.isArray(input)) return [];
  const ids = new Set<number>();
  return input.filter((sale): sale is ParkedSale => {
    if (!isRecord(sale) || !isPositiveInteger(sale.id) || ids.has(sale.id) ||
        !isPositiveInteger(sale.savedAt) || !Number.isFinite(new Date(sale.savedAt).getTime()) ||
        !isNonEmptyString(sale.warehouseId) || !isParkableCart(sale.cart) ||
        (sale.bankAccountId !== undefined && !isNonEmptyString(sale.bankAccountId)) ||
        (sale.creditPaymentMethod !== undefined &&
          (!isPaymentMethod(sale.creditPaymentMethod) || sale.creditPaymentMethod === "credit"))) return false;
    ids.add(sale.id);
    return true;
  });
}

export function canParkPosCart(cart: PosCart): boolean {
  return isParkableCart(cart);
}

export function saveParkedSale(
  parkedSales: readonly ParkedSale[],
  sale: Omit<ParkedSale, "id">,
  activeId?: number,
): ParkedSale[] {
  const previous = parkedSales.find(item => item.id === activeId && item.warehouseId === sale.warehouseId);
  let id = previous?.id ?? sale.savedAt;
  if (!previous) {
    const ids = new Set(parkedSales.map(item => item.id));
    while (ids.has(id)) id++;
  }
  return [{...sale, id}, ...parkedSales.filter(item => item.id !== id)];
}

export function findPosProduct(products: PosProduct[], term: string): PosProduct | undefined {
  const q = term.trim().toLocaleLowerCase();
  if (!q) return undefined;
  return products.find(p => p.barcode?.toLocaleLowerCase() === q)
    ?? products.find(p => p.reference?.toLocaleLowerCase() === q)
    ?? products.find(p => p.name.toLocaleLowerCase().includes(q));
}

export function findPosBarcodeProduct(products: PosProduct[], data: string, type: string): PosProduct | undefined {
  const code = data.trim();
  if (!code) return undefined;
  const exact = products.filter(product => product.barcode?.trim() === code);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;

  // Some scanners report UPC-A as EAN-13 with an extra leading zero.
  const alternate = type === "ean13" && /^0\d{12}$/.test(code) ? code.slice(1) :
    type === "upc_a" && /^\d{12}$/.test(code) ? "0" + code : undefined;
  if (!alternate) return undefined;
  const compatible = products.filter(product => product.barcode?.trim() === alternate);
  return compatible.length === 1 ? compatible[0] : undefined;
}

export function addPosLine(cart: PosCart, product: PosProduct, quantity = 1): PosCart {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new Error("الكمية غير صحيحة");
  const existing = cart.lines.find(l => l.productId === product.id);
  const nextQuantity = (existing?.quantity ?? 0) + quantity;
  if (product.trackStock && product.stock !== undefined && nextQuantity > product.stock) {
    throw new Error(`المخزون غير كافي: ${product.stock}`);
  }
  const lines = existing
    ? cart.lines.map(l => l.productId === product.id ? { ...l, quantity: nextQuantity } : l)
    : [...cart.lines, { productId: product.id, name: product.name, quantity, unitPrice: product.salePrice, discount: 0 }];
  return { ...cart, lines };
}

export function posTotals(cart: PosCart) {
  const subtotal = cart.lines.reduce((s, l) => s + Math.max(0, l.quantity * l.unitPrice - l.discount), 0);
  const discount = Math.min(subtotal, Math.max(0, cart.globalDiscount));
  const total = Math.max(0, subtotal - discount);
  const paid = Math.min(total, Math.max(0, cart.paidAmount));
  return { subtotal, discount, total, paid, remaining: total - paid, change: Math.max(0, cart.paidAmount - total) };
}

export function validateCheckout(cart: PosCart): string[] {
  const errors: string[] = [];
  if (!cart.lines.length) errors.push("السلة فارغة");
  for (const line of cart.lines) {
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) errors.push(`كمية غير صحيحة: ${line.name}`);
    if (!Number.isFinite(line.unitPrice) || line.unitPrice < 0) errors.push(`ثمن غير صحيح: ${line.name}`);
    if (!Number.isFinite(line.discount) || line.discount < 0 || line.discount > line.quantity * line.unitPrice) errors.push(`تخفيض غير صحيح: ${line.name}`);
  }
  const totals = posTotals(cart);
  if (cart.paymentMethod !== "credit" && totals.remaining > 0) errors.push("المبلغ المؤدى أقل من المجموع");
  if (cart.paymentMethod === "credit" && !cart.customerId) errors.push("اختار زبوناً مسجلاً للبيع بالدين");
  if (cart.paymentMethod === "credit" && (!Number.isFinite(cart.paidAmount) || cart.paidAmount < 0 || cart.paidAmount > totals.total)) errors.push("المبلغ المؤدى ما صالحش");
  return errors;
}

export function emptyPosCart(): PosCart {
  return { lines: [], globalDiscount: 0, paymentMethod: "cash", paidAmount: 0 };
}
