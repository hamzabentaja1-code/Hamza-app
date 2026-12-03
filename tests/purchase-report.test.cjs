const test=require('node:test');
const assert=require('node:assert/strict');
const {buildPurchaseReport}=require('../.test-build/domain/purchase-report.js');

const purchases=[
  {id:1,date:'15/11/2026',supplierName:'North',productName:'Box',qty:2,total:20,supplierInvoicePayableCentimes:1800,
    supplierInvoice:{number:'INV-1'},supplierOrderId:10},
  {id:2,date:'2026-12-03',supplierName:'North',productName:'Label',qty:1,total:5,supplierInvoicePayableCentimes:700,
    supplierInvoice:{number:'INV-2'},receiptGroupId:2},
  {id:3,date:'2026-12-03',supplierName:'North',productName:'Tape',qty:1,total:2.34,receiptGroupId:2},
  {id:4,date:'2026-12-03',supplierName:'South',productName:'Other',qty:1,total:3},
];
const payments=[
  {id:11,date:'04/12/2026',supplierName:'North',purchaseId:1,amount:4.12,method:'نقداً'},
  {id:12,date:'04/12/2026',supplierName:'North',amount:5.04,openingBalanceAppliedCentimes:504,method:'نقداً'},
  {id:13,date:'06/12/2026',supplierName:'North',purchaseId:2,amount:1,method:'نقداً'},
  {id:14,date:'04/12/2026',supplierName:'South',purchaseId:4,amount:2,method:'نقداً'},
  {id:15,date:'04/12/2026',supplierName:'North',purchaseId:100,amount:1.10,method:'نقداً'},
];

test('supplier report separates receipt value and current adjusted payable',()=>{
  const report=buildPurchaseReport(purchases,payments,{from:'2026-12-03',to:'2026-12-04',supplierName:'North'});
  assert.deepEqual(report.receipts.map(row=>row.entry.id),[2,3]);
  assert.equal(report.totals.receiptCentimes,734);
  assert.equal(report.totals.payableCentimes,934);
  assert.deepEqual(report.receipts.map(row=>row.reference),['BR-2','BR-2']);
  assert.equal(report.suppliers.length,1);
  assert.equal(report.suppliers[0].supplierName,'North');
});

test('filters supplier payments by payment date even for purchases outside the selected period',()=>{
  const report=buildPurchaseReport(purchases,payments,{from:'2026-12-04',to:'2026-12-04',supplierName:'North'});
  assert.equal(report.receipts.length,0);
  assert.equal(report.totals.linkedPaymentCentimes,412);
  assert.equal(report.totals.openingPaymentCentimes,504);
  assert.equal(report.totals.unlinkedPaymentCentimes,110);
  assert.deepEqual(report.payments.map(row=>row.kind),['linked','opening','unlinked']);
  assert.equal(report.payments[0].supplierInvoiceNumber,'INV-1');
  assert.equal(report.payments[0].purchaseReference,'BR-1');
});

test('all-time reporting includes legacy records while a dated filter needs a valid date',()=>{
  const legacy={id:88,supplierName:'Legacy',productName:'Label',qty:1,total:2.53,date:''};
  const report=buildPurchaseReport([...purchases,legacy],payments,{from:'',to:'',supplierName:''});
  assert.equal(report.totals.receiptCentimes,3287);
  assert.equal(report.totals.payableCentimes,3287);
  assert.deepEqual(report.suppliers.map(row=>row.supplierName),['Legacy','North','South']);
  assert.equal(buildPurchaseReport([legacy],[],{from:'2026-12-01',to:'',supplierName:''}).receipts.length,0);
  assert.throws(()=>buildPurchaseReport(purchases,payments,{from:'2026-02-30',to:'',supplierName:''}),/تاريخ البداية/);
});
