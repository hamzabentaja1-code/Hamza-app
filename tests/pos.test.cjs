const test = require('node:test');
const assert = require('node:assert/strict');
const {addPosLine, canParkPosCart, emptyPosCart, findPosBarcodeProduct, findPosProduct, normalizeParkedSales, posTotals, saveParkedSale, validateCheckout} = require('../.test-build/pos.js');

const products = [
  {id:'1', name:'Camera X1', reference:'CAM-X1', barcode:'123456', salePrice:1200, stock:3, trackStock:true},
  {id:'2', name:'Cable HDMI', reference:'CB-HD', barcode:'987654', salePrice:45, stock:20, trackStock:true},
];

test('POS search prioritizes exact barcode and reference before name match', () => {
  assert.equal(findPosProduct(products, '123456').id, '1');
  assert.equal(findPosProduct(products, 'CB-HD').id, '2');
  assert.equal(findPosProduct(products, 'camera').id, '1');
  assert.equal(findPosProduct(products, ''), undefined);
});

test('camera scanning matches stored barcodes without falling back to names or references', () => {
  assert.equal(findPosBarcodeProduct(products, ' 123456 ', 'code128').id, '1');
  assert.equal(findPosBarcodeProduct(products, 'CAM-X1', 'code128'), undefined);
  assert.equal(findPosBarcodeProduct(products, 'Camera', 'qr'), undefined);
  assert.equal(findPosBarcodeProduct([...products, {...products[0], id:'3'}], '123456', 'code128'), undefined);
});

test('camera scanning gives exact matches priority and accepts UPC-A/EAN-13 equivalents', () => {
  const upc = {...products[0], barcode:'012345678905'};
  const ean = {...products[1], barcode:'0012345678905'};
  assert.equal(findPosBarcodeProduct([upc, ean], ean.barcode, 'ean13'), ean);
  assert.equal(findPosBarcodeProduct([upc], ean.barcode, 'ean13'), upc);
  assert.equal(findPosBarcodeProduct([ean], upc.barcode, 'upc_a'), ean);
  assert.equal(findPosBarcodeProduct([upc], ean.barcode, 'code128'), undefined);
});

test('POS cart adds items and prevents quantities above stock', () => {
  const cart = addPosLine(emptyPosCart(), products[0], 2);
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].quantity, 2);
  assert.throws(() => addPosLine(cart, products[0], 2), /المخزون غير كافي/);
});

test('POS totals apply line and global discounts without going negative', () => {
  const cart = {
    ...emptyPosCart(),
    lines: [{productId:'1', name:'Camera X1', quantity:2, unitPrice:100, discount:10}],
    globalDiscount:25,
    paymentMethod:'cash',
    paidAmount:175,
  };
  assert.deepEqual(posTotals(cart), {
    subtotal:190, discount:25, total:165, paid:165, remaining:0, change:10,
  });
});

test('POS checkout rejects empty carts and underpaid cash checkouts', () => {
  assert.ok(validateCheckout(emptyPosCart()).includes('السلة فارغة'));
  const cart = {
    ...emptyPosCart(),
    lines: [{productId:'1', name:'Camera X1', quantity:1, unitPrice:100, discount:0}],
    paymentMethod:'cash',
    paidAmount:20,
  };
  assert.ok(validateCheckout(cart).includes('المبلغ المؤدى أقل من المجموع'));
  assert.ok(validateCheckout({...cart, paymentMethod:'credit'}).includes('اختار زبوناً مسجلاً للبيع بالدين'));
});

test('credit checkout requires a registered customer and a valid partial payment',()=>{
  const cart={...emptyPosCart(),lines:[{productId:'1',name:'Cable',quantity:2,unitPrice:10,discount:0}],paymentMethod:'credit',paidAmount:5};
  assert.ok(validateCheckout(cart).includes('اختار زبوناً مسجلاً للبيع بالدين'));
  assert.deepEqual(validateCheckout({...cart,customerId:'7'}),[]);
  assert.ok(validateCheckout({...cart,customerId:'7',paidAmount:25}).includes('المبلغ المؤدى ما صالحش'));
});

test('parked sales retain unfinished customer and payment intent through storage', () => {
  const cart = {...addPosLine(emptyPosCart(), products[0], 2), paymentMethod:'credit', globalDiscount:25};
  assert.equal(canParkPosCart(cart), true);
  assert.equal(canParkPosCart(emptyPosCart()), false);
  const sale = {warehouseId:'main', savedAt:12345, cart, creditPaymentMethod:'transfer'};
  const drafts = saveParkedSale([], sale);
  assert.deepEqual(normalizeParkedSales(JSON.parse(JSON.stringify(drafts))), drafts);
  assert.equal(posTotals(drafts[0].cart).total, 2375);
  assert.ok(validateCheckout(drafts[0].cart).length);
});

test('resaving a draft updates its warehouse record and keeps distinct IDs', () => {
  const sale = {warehouseId:'main', savedAt:12345, cart:addPosLine(emptyPosCart(), products[0])};
  const [first] = saveParkedSale([], sale);
  const [other] = saveParkedSale([first], {...sale, warehouseId:'aux'}, first.id);
  assert.notEqual(first.id, other.id);
  const saved = saveParkedSale([other, first], {...sale, cart:{...sale.cart, globalDiscount:10}}, first.id);
  assert.deepEqual(saved.map(item => item.id), [first.id, other.id]);
  assert.equal(saved[0].cart.globalDiscount, 10);
  assert.equal(first.cart.globalDiscount, 0);
});

test('parked-sale restore ignores malformed records and duplicate product lines', () => {
  const cart = addPosLine(emptyPosCart(), products[0]);
  const valid = {id:1, warehouseId:'main', savedAt:1000, cart};
  assert.deepEqual(normalizeParkedSales(undefined), []);
  assert.deepEqual(normalizeParkedSales([
    ...[null, {...valid, warehouseId:''}, {...valid, id:0}, {...valid, savedAt:9999999999999999}],
    {...valid, cart:{...cart, lines:[cart.lines[0], cart.lines[0]]}},
    {...valid, cart:{...cart, paymentMethod:'unknown'}},
    valid,
    {...valid, warehouseId:'aux'},
  ]), [valid]);
});
