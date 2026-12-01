const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createSupplierRfq,createSupplierRfqOffer,parseRfqPrice,supplierRfqOrderLines,normalizeSupplierRfqs,
} = require('../.test-build/domain/supplier-rfq.js');

const lines=[
  {productId:2,productName:'Box',qty:3},
  {productId:7,productName:'Label',qty:10},
];
const supplier={id:23,name:'Supplier'};

test('supplier quotes compare exact centimes and convert using quoted prices in request order',()=>{
  const request=createSupplierRfq(1,'2026-12-01',lines);
  const north=createSupplierRfqOffer(request,supplier,[parseRfqPrice('2,33'),parseRfqPrice('0.15')]);
  const south=createSupplierRfqOffer(request,{id:42,name:'Other'},[199,25]);
  assert.equal(north.totalCentimes,849);
  assert.equal(south.totalCentimes,847);
  request.offers.push(north,south);
  assert.deepEqual(supplierRfqOrderLines(request,42),[
    {...lines[0],unitCost:1.99},
    {...lines[1],unitCost:0.25},
  ]);
  assert.throws(()=>supplierRfqOrderLines(request,99));
  assert.throws(()=>supplierRfqOrderLines({...request,convertedOrderId:2},42));
});

test('supplier quotes reject duplicate products, malformed prices and incomplete responses',()=>{
  assert.throws(()=>createSupplierRfq(1,'2026-12-01',[lines[0],lines[0]]));
  assert.throws(()=>createSupplierRfq(1,'2026-12-01',[{...lines[0],qty:0}]));
  const request=createSupplierRfq(1,'2026-12-01',lines);
  for(const price of ['','-1','1.001','1e3','Infinity','99999999999999999']){
    assert.throws(()=>parseRfqPrice(price));
  }
  assert.equal(parseRfqPrice('0'),0);
  assert.equal(parseRfqPrice('4.5'),450);
  assert.throws(()=>createSupplierRfqOffer(request,supplier,[100]));
  assert.throws(()=>createSupplierRfqOffer(request,supplier,[Number.MAX_SAFE_INTEGER,100]));
});

test('backup normalization preserves order linkage and recalculates valid offer totals',()=>{
  const stored={
    ...createSupplierRfq(1,'2026-12-01',lines),
    offers:[
      {supplierId:23,supplierName:'Supplier',unitCostsCentimes:[233,15],totalCentimes:10},
      {supplierId:23,supplierName:'Supplier duplicate',unitCostsCentimes:[100,15]},
      {supplierId:42,supplierName:'Broken',unitCostsCentimes:[100]},
    ],
    convertedOrderId:42,selectedSupplierId:23,
  };
  assert.deepEqual(normalizeSupplierRfqs(undefined),[]);
  const restored=normalizeSupplierRfqs([stored,{...stored,id:7,lines:[null]},stored]);
  assert.equal(restored.length,1);
  assert.equal(restored[0].convertedOrderId,42);
  assert.equal(restored[0].selectedSupplierId,23);
  assert.equal(restored[0].offers.length,1);
  assert.equal(restored[0].offers[0].totalCentimes,849);
});
