const test = require('node:test');
const assert = require('node:assert/strict');
const { convertQuote, isValidIsoDate } = require('../.test-build/domain/document-conversion.js');

test('invoice conversion preserves stock', () => {
  const products = [{id:7,qty:10}];
  const result = convertQuote({id:1,productName:'Widget',customerName:'Client',qty:2,unitPrice:500,total:1000,lines:[{productId:7,productName:'Widget',qty:2,unitPrice:500,total:1000}]},'invoice',[],products,99,'04/11/2026');
  assert.equal(result.document.number,'FAC-99');
  assert.deepEqual(result.updatedProducts,products);
});

test('invoice conversion preserves optional notes for PDF output', () => {
  const result=convertQuote({id:10,productName:'Widget',customerName:'Client',qty:1,unitPrice:500,total:500,notes:'Due on delivery',lines:[{productId:7,productName:'Widget',qty:1,unitPrice:500,total:500}]},'invoice',[],[{id:7,qty:4}],110,'12/11/2026');
  assert.equal(result.document.notes,'Due on delivery');
});

test('delivery conversion deducts stock and blocks duplicate conversion', () => {
  const quote = {id:2,productName:'Widget',customerName:'Client',qty:3,unitPrice:100,total:300,lines:[{productId:7,productName:'Widget',qty:3,unitPrice:100,total:300}]};
  const products = [{id:7,qty:8}];
  const result = convertQuote(quote,'delivery',[],products,100,'04/11/2026');
  assert.equal(result.document.number,'BL-100');
  assert.equal(result.updatedProducts[0].qty,5);
  assert.throws(() => convertQuote(quote,'delivery',[result.document],products,101,'04/11/2026'));
});

test('delivery conversion rejects insufficient stock', () => {
  const quote = {id:3,productName:'Widget',customerName:'Client',qty:4,unitPrice:100,total:400,lines:[{productId:7,productName:'Widget',qty:4,unitPrice:100,total:400}]};
  assert.throws(() => convertQuote(quote,'delivery',[],[{id:7,qty:2}],102,'04/11/2026'));
});

test('pro forma keeps quote validity without changing stock', () => {
  const quote = {id:4,productName:'Widget',customerName:'Client',qty:2,unitPrice:100,total:200,validUntil:'2026-11-30',lines:[{productId:7,productName:'Widget',qty:2,unitPrice:100,total:200}]};
  const products = [{id:7,qty:8}];
  const result = convertQuote(quote,'proforma',[],products,103,'11/11/2026');
  assert.equal(result.document.number,'PRO-103');
  assert.equal(result.document.validUntil,'2026-11-30');
  assert.deepEqual(result.updatedProducts,products);
});

test('ISO quote validity accepts real calendar dates and rejects malformed dates', () => {
  assert.equal(isValidIsoDate('2026-11-30'),true);
  assert.equal(isValidIsoDate('2024-02-29'),true);
  assert.equal(isValidIsoDate('2026-02-29'),false);
  assert.equal(isValidIsoDate('2026-13-01'),false);
  assert.equal(isValidIsoDate('30/11/2026'),false);
});

test('customer order preserves quote lines and stock, and shares the conversion history', () => {
  const lines = [{productId:7,productName:'Widget',qty:2,unitPrice:100,total:200}];
  const quote = {id:5,productName:'Widget',customerName:'Client',qty:2,unitPrice:100,total:200,lines,notes:'Pack separately'};
  const products = [{id:7,qty:8}];
  const order = convertQuote(quote,'order',[],products,104,'12/11/2026');
  assert.equal(order.document.number,'BC-104');
  assert.equal(order.document.notes,'Pack separately');
  assert.deepEqual(order.document.lines,lines);
  assert.deepEqual(order.updatedProducts,products);
  assert.throws(() => convertQuote(quote,'order',[order.document],products,105,'12/11/2026'));

  const delivery = convertQuote(quote,'delivery',[order.document],products,105,'12/11/2026');
  assert.equal(delivery.document.sourceQuoteId,order.document.sourceQuoteId);
  assert.equal(delivery.updatedProducts[0].qty,6);
  assert.throws(() => convertQuote(quote,'delivery',[order.document,delivery.document],products,106,'12/11/2026'));
});
