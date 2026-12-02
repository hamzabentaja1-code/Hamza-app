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

const {createPartialPurchaseReceipt,remainingPurchaseOrderLines,purchaseReceiptLineTotals,getReceivablePurchaseDocument,saveSupplierReceiptInvoice}=require('../.test-build/purchases.js');
const makeReceiptInput=(id,warehouseId='w1')=>({id,number:'BR-'+id,warehouseId,createdAt:'2026-12-02T05:25:00Z'});
const pick=(orderLine,quantity)=>({orderLine,quantity});

test('two batches on duplicate SKUs post exact cents and retain stable source positions through restore',()=>{
  const order=changePurchaseStatus(create('order','batch',{lines:[{...line,quantity:3,unitCost:10.01,discount:1.01},{...line,quantity:2,unitCost:21.07,discount:.15}],globalDiscount:2.01}),'confirmed');
  const first=createPartialPurchaseReceipt(order.id,[pick(1,1),pick(0,1)],makeReceiptInput('batch-first'),[order]);
  assert.deepEqual(first.lines.map(l=>l.receiptPricing.orderLine),[0,1]);
  assert.deepEqual(first.lines.map(l=>l.unitCost),[10.01,21.07]);
  assert.equal(getReceivablePurchaseDocument(first.id,[order,first]),first);
  assert.deepEqual(remainingPurchaseOrderLines(order,[order,first]),[]);
  const firstPosted=changePurchaseStatus(first,'received');
  const restored=normalizePurchaseDocuments(JSON.parse(JSON.stringify([order,firstPosted])));
  assert.deepEqual(remainingPurchaseOrderLines(order,restored),[2,1]);
  const second=createPartialPurchaseReceipt(order.id,[pick(0,2),pick(1,1)],makeReceiptInput('batch-second','w2'),restored);
  assert.deepEqual(purchaseReceiptLineTotals(first),[940,2040]);
  assert.deepEqual(purchaseReceiptLineTotals(second),[1880,2040]);
  assert.deepEqual(second.lines.map(l=>l.quantity),[2,1]);
  assert.equal(purchaseReceiptLineTotals(first).concat(purchaseReceiptLineTotals(second)).reduce((a,b)=>a+b),Math.round(purchaseTotals(order).total*100));
  assert.equal(getReceivablePurchaseDocument(second.id,[...restored,second]),second);
  const both=[...restored,changePurchaseStatus(second,'received')];
  assert.deepEqual(remainingPurchaseOrderLines(order,both),[0,0]);
  assert.throws(()=>createPartialPurchaseReceipt(order.id,[pick(1,1)],makeReceiptInput('excess'),both));
  const updated=saveSupplierReceiptInvoice(both,first.id,{number:'F-123',date:'2026-12-03'});
  assert.deepEqual(purchaseReceiptLineTotals(updated.find(doc=>doc.id===first.id)),purchaseReceiptLineTotals(first));
  assert.deepEqual(remainingPurchaseOrderLines(order,updated),[0,0]);
});

test('partial drafts reserve one batch and cancellation, over-receipt, legacy and stale or altered postings are safe',()=>{
  const order=changePurchaseStatus(create('order','guard-order',{warehouseId:'w1'}),'confirmed');
  const first=createPartialPurchaseReceipt(order.id,[pick(0,1)],makeReceiptInput('guard-first'),[order]);
  assert.throws(()=>createPartialPurchaseReceipt(order.id,[pick(0,1)],makeReceiptInput('other'),[order,first]),/من قبل/);
  assert.throws(()=>createPartialPurchaseReceipt(order.id,[pick(0,1)],makeReceiptInput('wrong','other'),[order]),/المخزن/);
  for(const selections of [[pick(0,3)],[pick(0,1),pick(0,1)],[pick(0,-1)],[pick(0,.0000001)],[pick(1,1)],[]]){
    assert.throws(()=>createPartialPurchaseReceipt(order.id,selections,makeReceiptInput('invalid'),[order]));
  }
  const cancelled=changePurchaseStatus(first,'cancelled');
  assert.deepEqual(remainingPurchaseOrderLines(order,[order,cancelled]),[2]);
  const second=createPartialPurchaseReceipt(order.id,[pick(0,2)],makeReceiptInput('guard-second'),[order,cancelled]);
  assert.equal(getReceivablePurchaseDocument(second.id,[order,cancelled,second]),second);
  assert.throws(()=>getReceivablePurchaseDocument(second.id,[changePurchaseStatus(order,'cancelled'),second]));
  assert.throws(()=>getReceivablePurchaseDocument(second.id,[order,{...second,warehouseId:'other'}]));
  assert.throws(()=>getReceivablePurchaseDocument(second.id,[order,{...second,globalDiscount:.01}]));
  assert.throws(()=>getReceivablePurchaseDocument(second.id,[order,{...second,lines:[{...second.lines[0],receiptPricing:{...second.lines[0].receiptPricing,globalCentimes:1}}]}]));
  const full=changePurchaseStatus(convertPurchaseDocument(order,'receipt',makeReceiptInput('legacy'),[order]),'received');
  assert.throws(()=>getReceivablePurchaseDocument(second.id,[order,full,second]),/من قبل/);
  assert.deepEqual(remainingPurchaseOrderLines(order,[order,full]),[]);
  const corrupted=changePurchaseStatus({...first,lines:first.lines.map(l=>({...l,receiptPricing:undefined}))},'received');
  assert.deepEqual(remainingPurchaseOrderLines(order,normalizePurchaseDocuments([order,corrupted])),[]);
});

test('small fractional receipts preserve all nominal cents without a negative line posting',()=>{
  for(let cents=1;cents<41;cents++){
    const order=changePurchaseStatus(create('order','fraction-'+cents,{lines:[{...line,quantity:.6,unitCost:cents/100,discount:cents*.002},{...line,quantity:.3,unitCost:cents/300,discount:0}],globalDiscount:cents*.001}),'confirmed');
    const docs=[order],amounts=[];
    for(let i=0;i<3;i++){
      const draft=createPartialPurchaseReceipt(order.id,[pick(0,.2),pick(1,.1)],makeReceiptInput('f-'+i),docs);
      assert.equal(getReceivablePurchaseDocument(draft.id,[...docs,draft]),draft);
      const lineTotals=purchaseReceiptLineTotals(draft);
      assert.ok(lineTotals.every(value=>Number.isSafeInteger(value)&&value>=0));
      assert.equal(lineTotals.reduce((a,b)=>a+b),Math.round(purchaseTotals(draft).total*100));
      amounts.push(...lineTotals);
      docs.push(changePurchaseStatus(draft,'received'));
    }
    assert.deepEqual(remainingPurchaseOrderLines(order,docs),[0,0]);
    assert.equal(amounts.reduce((a,b)=>a+b),Math.round(purchaseTotals(order).total*100));
  }
});

test('legacy receipt postings match the displayed total even with small global discounts and tiny final lines',()=>{
  const receipt=create('receipt','legacy-round',{warehouseId:'w1',lines:[...Array.from({length:6},()=>({...line,quantity:1,unitCost:.01,discount:0})),{...line,quantity:1,unitCost:.001,discount:0}],globalDiscount:.04});
  const ledger=purchaseReceiptLineTotals(receipt);
  assert.ok(ledger.every(value=>Number.isSafeInteger(value)&&value>=0));
  assert.equal(ledger.reduce((a,b)=>a+b),Math.round(purchaseTotals(receipt).total*100));
});
