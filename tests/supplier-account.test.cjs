const test=require('node:test');
const assert=require('node:assert/strict');
const {linkSupplierInvoice,parseSupplierInvoiceTotal,reconcileSupplierInvoice,supplierPurchaseTotal,purchaseOutstanding,recordSupplierPayment,recordSupplierOpeningPayment,supplierAccountBalances,normalizeSupplierPayments,normalizePurchasePaidAmount}=require('../.test-build/supplier-account.js');

const purchase={id:9,supplierName:'Fournisseur',total:1000,paidAmount:200};
test('partial supplier payments reduce only the linked purchase balance',()=>{
  const first=recordSupplierPayment({purchase,payments:[],amount:300,id:1,date:'11/11/2026',method:'تحويل',bankAccountId:'bank-1'});
  assert.equal(purchaseOutstanding(purchase,[first]),500);
  assert.equal(purchaseOutstanding({...purchase,id:10},[first]),800);
});
test('supplier payment rejects overpayment and requires cheque reference',()=>{
  assert.throws(()=>recordSupplierPayment({purchase,payments:[],amount:801,id:2,date:'today',method:'نقداً'}));
  assert.throws(()=>recordSupplierPayment({purchase,payments:[],amount:50,id:3,date:'today',method:'شيك'}));
  assert.throws(()=>recordSupplierPayment({purchase,payments:[],amount:50,id:30,date:'today',method:'تحويل'}),/الحساب البنكي/);
});
test('supplier balances group purchases and payments by supplier',()=>{
  const payment=recordSupplierPayment({purchase,payments:[],amount:300,id:4,date:'today',method:'نقداً'});
  assert.deepEqual(supplierAccountBalances([purchase,{id:10,supplierName:'Fournisseur',total:50,paidAmount:0}],[payment]),[
    {supplierName:'Fournisseur',purchaseCount:2,total:1050,paid:500,openingBalanceCentimes:0,openingBalancePaidCentimes:0,outstanding:550},
  ]);
});
test('normalizer drops malformed supplier payment records',()=>{
  const payment=recordSupplierPayment({purchase,payments:[],amount:10,id:5,date:'today',method:'نقداً'});
  assert.equal(normalizeSupplierPayments([payment,{id:'bad'}]).length,1);
  assert.deepEqual(normalizeSupplierPayments(null),[]);
});
test('legacy purchases without settlement history are migrated as settled',()=>{
  assert.equal(normalizePurchasePaidAmount(90,undefined),90);
  assert.equal(normalizePurchasePaidAmount(90,20),20);
  assert.equal(normalizePurchasePaidAmount(90,120),90);
});
test('supplier opening balances remain separate from purchases and accept partial payments',()=>{
  const opening=recordSupplierOpeningPayment({supplierName:'Supplier B',remainingCentimes:15000,amount:50,id:7,date:'today',method:'نقداً'});
  const rows=supplierAccountBalances([purchase],[],[{supplierName:'Supplier B',amountCentimes:15000}]);
  assert.equal(rows.find(row=>row.supplierName==='Supplier B').outstanding,150);
  const paidRows=supplierAccountBalances([purchase],[opening],[{supplierName:'Supplier B',amountCentimes:15000}]);
  assert.deepEqual(paidRows.find(row=>row.supplierName==='Supplier B'),{supplierName:'Supplier B',purchaseCount:0,total:0,paid:0,openingBalanceCentimes:15000,openingBalancePaidCentimes:5000,outstanding:100});
  assert.equal(normalizeSupplierPayments([opening,{id:'bad'}]).length,1);
});
test('supplier opening payment rejects overpayment and invalid cheque details',()=>{
  assert.throws(()=>recordSupplierOpeningPayment({supplierName:'Supplier B',remainingCentimes:1000,amount:11,id:8,date:'today',method:'نقداً'}),/أكبر من الدين/);
  assert.throws(()=>recordSupplierOpeningPayment({supplierName:'Supplier B',remainingCentimes:1000,amount:5,id:9,date:'today',method:'شيك'}),/مرجع الشيك/);
});


test('supplier invoices link a whole receipt without changing quantities or balances',()=>{
  const receipts=[
    {id:10,receiptGroupId:10,supplierName:'North',qty:2,total:30,paidAmount:4},
    {id:11,receiptGroupId:10,supplierName:'North',qty:1,total:20,paidAmount:0},
    {id:12,supplierName:'North',qty:1,total:25,paidAmount:0},
    {id:13,supplierName:'South',qty:1,total:5,paidAmount:0},
  ];
  const saved=linkSupplierInvoice(receipts,{receiptId:10,number:' INV-53 ',date:'2026-12-01'});
  assert.deepEqual(saved[0],{...receipts[0],supplierInvoice:{number:'INV-53',date:'2026-12-01'}});
  assert.deepEqual(saved[1],{...receipts[1],supplierInvoice:saved[0].supplierInvoice});
  assert.equal(saved[2],receipts[2]);
  assert.deepEqual(saved.map(row=>purchaseOutstanding(row,[])),receipts.map(row=>purchaseOutstanding(row,[])));
  assert.throws(()=>linkSupplierInvoice(saved,{receiptId:12,number:'inv-53',date:'2026-12-01'}));
  assert.throws(()=>linkSupplierInvoice(saved,{receiptId:12,number:'B',date:'2026-02-30'}));
  assert.doesNotThrow(()=>linkSupplierInvoice(saved,{receiptId:13,number:'INV-53',date:'2026-12-01'}));
  assert.throws(()=>linkSupplierInvoice(saved,{receiptId:99,number:'B',date:'2026-12-01'}));
});

test('supplier invoice totals accept local decimal formats and reject invalid precision',()=>{
  assert.equal(parseSupplierInvoiceTotal(' 42,30 '),4230);
  assert.equal(parseSupplierInvoiceTotal('٤٢٫٣'),4230);
  assert.equal(parseSupplierInvoiceTotal('۴۲.۳۰'),4230);
  assert.equal(parseSupplierInvoiceTotal('0'),0);
  for(const value of ['', '-1', '+7', '42.005', '1e2', '1,000.00', '90071992547409.92']){
    assert.throws(()=>parseSupplierInvoiceTotal(value));
  }
});

test('supplier invoice discrepancies change payable balances while preserving receipt figures',()=>{
  const receipts=[
    {id:10,receiptGroupId:10,supplierName:'North',qty:3,unitCost:10,total:30,paidAmount:4},
    {id:11,receiptGroupId:10,supplierName:'North',qty:2,unitCost:10,total:20,paidAmount:0},
    {id:12,supplierName:'North',qty:1,unitCost:25,total:25,paidAmount:0},
  ];
  const payment=recordSupplierPayment({purchase:receipts[0],payments:[],amount:6,id:1,date:'2026-12-01',method:'نقداً'});
  const saved=reconcileSupplierInvoice(receipts,[payment],{
    receiptId:10,number:'INV-51',date:'2026-12-01',totalCentimes:4001,
  });
  assert.deepEqual(saved.map(row=>row.total),[30,20,25]);
  assert.deepEqual(saved.map(row=>row.qty),[3,2,1]);
  assert.deepEqual(saved.map(row=>row.unitCost),[10,10,25]);
  assert.deepEqual(saved.map(supplierPurchaseTotal),[25.01,15,25]);
  assert.deepEqual(saved[0].supplierInvoice,{number:'INV-51',date:'2026-12-01',totalCentimes:4001});
  assert.deepEqual(saved[1].supplierInvoice,saved[0].supplierInvoice);
  assert.equal(saved[2],receipts[2]);
  assert.deepEqual(saved.map(row=>purchaseOutstanding(row,[payment])),[15.01,15,25]);
  assert.equal(supplierAccountBalances(saved,[payment])[0].total,65.01);
  assert.equal(supplierAccountBalances(saved,[payment])[0].outstanding,55.01);
  assert.throws(()=>recordSupplierPayment({
    purchase:saved[0],payments:[payment],amount:15.02,id:2,date:'2026-12-01',method:'نقداً',
  }));
  assert.equal(recordSupplierPayment({
    purchase:saved[0],payments:[payment],amount:15.01,id:2,date:'2026-12-01',method:'نقداً',
  }).amount,15.01);
});

test('invoice reconciliation protects recorded payments and legacy settled receipts',()=>{
  const rows=[
    {id:10,receiptGroupId:10,supplierName:'North',total:30,paidAmount:28},
    {id:11,receiptGroupId:10,supplierName:'North',total:20},
  ];
  const payment={id:1,purchaseId:10,supplierName:'North',amount:2,date:'2026-12-01',method:'نقداً'};
  const invoice={receiptId:10,number:'INV-51',date:'2026-12-01'};
  assert.throws(()=>reconcileSupplierInvoice(rows,[payment],{...invoice,totalCentimes:4999}),/مجموع الأداءات/);
  const saved=reconcileSupplierInvoice(rows,[payment],{...invoice,totalCentimes:5001});
  assert.deepEqual(saved.map(supplierPurchaseTotal),[30.01,20]);
  const relinked=linkSupplierInvoice(saved,{...invoice,number:'INV-52'});
  assert.equal(relinked[1].supplierInvoice.totalCentimes,5001);
  assert.deepEqual(relinked.map(supplierPurchaseTotal),[30.01,20]);
});
