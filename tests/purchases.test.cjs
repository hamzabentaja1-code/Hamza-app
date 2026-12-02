const test=require('node:test');
const assert=require('node:assert/strict');
const {createPurchaseDocument,normalizePurchaseDocuments,changePurchaseStatus,convertPurchaseDocument,prepareSupplierReturn,purchaseTotals}=require('../.test-build/purchases.js');
const line={productId:'p1',description:'Camera',quantity:2,unitCost:100,discount:10};
const create=(kind,id='doc-1',extra={})=>createPurchaseDocument({id,number:`PO-${id}`,kind,supplierId:'s1',lines:[line],createdAt:'2026-11-15T10:00:00.000Z',...extra});

test('creates, validates and calculates purchase document totals',()=>{
  const request=create('request');
  assert.equal(request.status,'draft');
  assert.equal(purchaseTotals(request).total,190);
  assert.throws(()=>createPurchaseDocument({id:'x',number:'x',kind:'receipt',supplierId:'s1',lines:[line],createdAt:'now'},[]),/المخزن/);
});

test('purchase documents move request to order to warehouse receipt',()=>{
  const request=changePurchaseStatus(create('request'),'confirmed');
  const order=convertPurchaseDocument(request,'order',{id:'doc-2',number:'PO-doc-2',createdAt:'2026-11-15T11:00:00.000Z'},[request]);
  const confirmedOrder=changePurchaseStatus(order,'confirmed');
  const receipt=convertPurchaseDocument(confirmedOrder,'receipt',{id:'doc-3',number:'PO-doc-3',createdAt:'2026-11-15T12:00:00.000Z',warehouseId:'w1'},[request,order]);
  assert.equal(receipt.kind,'receipt');
  assert.equal(receipt.warehouseId,'w1');
  assert.equal(receipt.sourceDocumentId,order.id);
  assert.deepEqual(receipt.lines,request.lines);
  assert.throws(()=>convertPurchaseDocument(request,'receipt',{id:'x',number:'x',createdAt:'now',warehouseId:'w1'},[request]));
  assert.throws(()=>convertPurchaseDocument(confirmedOrder,'receipt',{id:'x',number:'x',createdAt:'now'},[request,order]));
});

test('normalizes legacy-safe purchase documents and drops malformed or duplicate IDs',()=>{
  const valid=create('order');
  const restored=normalizePurchaseDocuments([valid,{...valid,id:'duplicate'},{...valid,id:'bad',status:'received'},{id:'x'}]);
  assert.equal(restored.length,1);
  assert.equal(restored[0].number,valid.number);
});

test('confirmed supplier credit notes cannot be cancelled after they affect the account',()=>{
  const credit=changePurchaseStatus(create('supplier_credit'),'confirmed');
  assert.throws(()=>changePurchaseStatus(credit,'cancelled'),/تلغي إشعار دائن/);
});

test('supplier physical returns remove available stock once and respect purchased quantity',()=>{
  const credit=create('supplier_credit','credit-1',{sourceDocumentId:'9',physicalReturn:true,warehouseId:'w1',lines:[{...line,quantity:2,unitCost:100,discount:0}]});
  const movements=[{id:'in-1',productId:'p1',warehouseId:'w1',kind:'purchase',quantity:4,unitCost:100,createdAt:'2026-11-15T10:00:00.000Z'}];
  const movement=prepareSupplierReturn({document:credit,purchase:{id:9,productId:'p1',qty:4,unitCost:100},movements,previouslyReturnedQuantity:1,createdAt:'2026-11-15T12:00:00.000Z'});
  assert.equal(movement.kind,'return_out');
  assert.equal(movement.quantity,2);
  assert.throws(()=>prepareSupplierReturn({document:credit,purchase:{id:9,productId:'p1',qty:4,unitCost:100},movements,previouslyReturnedQuantity:3,createdAt:'2026-11-15T12:00:00.000Z'}),/الكمية اللي تشرت/);
  assert.throws(()=>prepareSupplierReturn({document:credit,purchase:{id:9,productId:'p1',qty:4,unitCost:100},movements:[{...movements[0],quantity:1}],previouslyReturnedQuantity:0,createdAt:'2026-11-15T12:00:00.000Z'}),/ما كافيش/);
});

test('paid and partially paid physical returns post one stock debit and durable noncash credit',()=>{
  const {stageSupplierReturn}=require('../.test-build/purchases.js');
  const {warehouseStock}=require('../.test-build/inventory.js');
  const {supplierAccountLedger,normalizeSupplierPayments,recordSupplierCredit}=require('../.test-build/supplier-account.js');
  const {calculateCashBalance}=require('../.test-build/domain/cash-register.js');
  const {calculateBankBalance}=require('../.test-build/domain/bank-accounts.js');
  const date='2026-11-28',createdAt=date+'T12:00:00.000Z';
  const document=createPurchaseDocument({id:'return-1',number:'AV-1',kind:'supplier_credit',sourceDocumentId:'9',supplierId:'s1',warehouseId:'w',physicalReturn:true,createdAt,lines:[{productId:'p',description:'Product',quantity:1,unitCost:30,discount:0}]});
  const movements=[{id:'restock',kind:'purchase',quantity:3,productId:'p',warehouseId:'w',createdAt}];
  for(const [paidAmount,expected] of [[100,3000],[80,1000]]){
    const purchase={id:9,productId:'p',qty:3,unitCost:30,total:100,paidAmount,supplierName:'Supplier'};
    const input={document,purchase,documents:[document],movements,payments:[],id:11,date,createdAt};
    const {movement,credit}=stageSupplierReturn(input);
    const reloaded=normalizeSupplierPayments(JSON.parse(JSON.stringify([credit])));
    assert.deepEqual(reloaded,[credit]);
    assert.equal(warehouseStock([...movements,movement],'p','w'),2);
    const ledger=supplierAccountLedger([purchase],reloaded);
    assert.equal(ledger.dueByPurchase.get(9),0);
    assert.equal(ledger.balances[0].availableCreditCentimes,expected);
    assert.equal(ledger.balances[0].historicalReturnsCentimes,undefined);
    assert.equal(ledger.balances[0].paid,paidAmount);
    const future={...purchase,id:10,total:5,paidAmount:0};
    const other={...future,id:12,supplierName:'Other'};
    const next=supplierAccountLedger([purchase,future,other],reloaded);
    assert.equal(next.dueByPurchase.get(10),0);
    assert.equal(next.dueByPurchase.get(12),500);
    assert.equal(next.balances.find(item=>item.supplierName==='Supplier').availableCreditCentimes,expected-500);
    const bank={id:'bank',openingBalanceCentimes:10000};
    assert.equal(calculateBankBalance(bank,[],[],reloaded),calculateBankBalance(bank,[],[],[]));
    const cash={openingBalanceCentimes:10000,openingDate:date,manualEntries:[]};
    const sources={payments:[],purchases:[],expenses:[],refunds:[]};
    assert.equal(calculateCashBalance(cash,{...sources,supplierPayments:reloaded}),calculateCashBalance(cash,{...sources,supplierPayments:[]}));
    assert.throws(()=>stageSupplierReturn({...input,movements:[...movements,movement]}),/من قبل/);
    assert.throws(()=>stageSupplierReturn({...input,payments:reloaded,id:14}),/من قبل/);
    assert.throws(()=>recordSupplierCredit({purchase,payments:[],amount:30,id:12,date,reference:'AV-2'}),/أكبر من الدين/);
  }
});

test('supplier returns count archived and confirmed quantity and reject excess source value',()=>{
  const {stageSupplierReturn}=require('../.test-build/purchases.js');
  const date='2026-11-28',createdAt=date+'T12:00:00.000Z';
  const document=createPurchaseDocument({id:'new',number:'AV-new',kind:'supplier_credit',sourceDocumentId:'9',supplierId:'s1',warehouseId:'w',physicalReturn:true,createdAt,lines:[{productId:'p',description:'Product',quantity:1,unitCost:30,discount:0}]});
  const archived={id:3,purchaseId:9,supplierName:'Supplier',productName:'Product',qty:1,amountCentimes:3000,unitCost:30,date,reason:''};
  const purchase={id:9,productId:'p',qty:3,unitCost:30,total:90,paidAmount:90,supplierName:'Supplier',historicalSupplierReturns:[archived]};
  const movements=[{id:'receipt',productId:'p',warehouseId:'w',kind:'purchase',quantity:8,createdAt}];
  const confirmed={...document,id:'old',number:'AV-old',status:'confirmed'};
  const input={document,purchase,documents:[confirmed],movements,payments:[],id:11,date,createdAt};
  const {supplierAccountLedger}=require('../.test-build/supplier-account.js');
  const staged=stageSupplierReturn(input);
  assert.equal(staged.movement.quantity,1);
  const reconciled=supplierAccountLedger([purchase],[staged.credit]).balances[0];
  assert.equal(reconciled.availableCreditCentimes,6000);
  assert.equal(reconciled.historicalReturnsCentimes,3000);
  assert.throws(()=>stageSupplierReturn({...input,purchase:{...purchase,qty:2}}),/الكمية اللي تشرت/);
  assert.throws(()=>stageSupplierReturn({...input,purchase:{...purchase,total:89.99}}),/قيمة الشراء/);
  assert.throws(()=>stageSupplierReturn({...input,document:{...document,globalDiscount:1}}),/قيمة الشراء/);
  assert.throws(()=>stageSupplierReturn({...input,movements:[]}),/ما كافيش/);
});

test('supplier invoice references attach to a whole received receipt without changing its accounting snapshot',()=>{
  const {saveSupplierReceiptInvoice}=require('../.test-build/purchases.js');
  const multi=[line,{productId:'p2',description:'Cable',quantity:3,unitCost:2.5,discount:0}];
  const draft=create('receipt','r1',{warehouseId:'w1',lines:multi,globalDiscount:2});
  const receipt=changePurchaseStatus(draft,'received');
  const sameSupplier={...receipt,id:'r2',number:'PO-r2'};
  const otherSupplier={...receipt,id:'r3',number:'PO-r3',supplierId:'s2'};
  const input={number:' FA-007 ',date:'2026-12-02'};
  assert.throws(()=>saveSupplierReceiptInvoice([draft],'r1',input),/استلام مؤكد/u);
  assert.throws(()=>saveSupplierReceiptInvoice([receipt],'r1',{...input,date:'2026-02-30'}),/تاريخ صحيح/u);
  const linked=saveSupplierReceiptInvoice([receipt,sameSupplier,otherSupplier],'r1',input);
  assert.equal(receipt.supplierInvoice,undefined);
  assert.equal(linked[0].supplierInvoice.number,'FA-007');
  assert.deepEqual(linked[0].lines,receipt.lines);
  assert.equal(purchaseTotals(linked[0]).total,195.5);
  assert.equal(linked[0].status,'received');
  assert.deepEqual(normalizePurchaseDocuments(JSON.parse(JSON.stringify(linked))),linked);
  assert.throws(()=>saveSupplierReceiptInvoice(linked,'r2',{...input,number:'ｆａ-007'}),/مسجل/u);
  assert.doesNotThrow(()=>saveSupplierReceiptInvoice(linked,'r3',input));
  assert.doesNotThrow(()=>saveSupplierReceiptInvoice(linked,'r1',{...input,date:'2026-12-03'}));
  assert.equal(normalizePurchaseDocuments([{...receipt,supplierInvoice:{number:'',date:'0'}}])[0].supplierInvoice,undefined);
});

test('a second full receipt cannot post stock and debt again even if an older backup already has both drafts',()=>{
  const {getReceivablePurchaseDocument,canCreateFullReceipt}=require('../.test-build/purchases.js');
  const order=changePurchaseStatus(create('order','o'),'confirmed');
  const extra={id:'r1',number:'REC-1',warehouseId:'w1',createdAt:'2026-12-02'};
  const first=convertPurchaseDocument(order,'receipt',extra,[order]);
  assert.equal(canCreateFullReceipt(order.id,[order,first]),false);
  assert.throws(()=>convertPurchaseDocument(order,'receipt',{...extra,id:'r2',number:'REC-2'},[order,first]),/من قبل/u);
  assert.equal(canCreateFullReceipt(order.id,[order,changePurchaseStatus(first,'cancelled')]),true);
  const posted=changePurchaseStatus(first,'received');
  const oldDuplicate={...first,id:'r2',number:'REC-2'};
  assert.throws(()=>getReceivablePurchaseDocument('r1',[order,posted]),/مستلم/u);
  assert.throws(()=>getReceivablePurchaseDocument('r2',[order,posted,oldDuplicate]),/من قبل/u);
  assert.equal(getReceivablePurchaseDocument('r1',[order,first]),first);
});
