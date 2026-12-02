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

test('a delivery created after an invoice records the note without issuing stock twice',()=>{
  const lines=[{productId:7,productName:'Widget',qty:3,unitPrice:100,total:300}];
  const quote={id:5,productName:'Widget',customerName:'Client',qty:3,unitPrice:100,total:300,lines};
  const products=[{id:7,qty:0}];
  const result=convertQuote(quote,'delivery',[],products,104,'12/11/2026',true);
  assert.equal(result.document.type,'delivery');
  assert.equal(result.document.lines[0].qty,3);
  assert.deepEqual(result.updatedProducts,products);
  assert.throws(()=>convertQuote(quote,'delivery',[result.document],products,105,'12/11/2026',true),/already/);
});

test('customer orders stay off stock and can only be fulfilled with a linked delivery',()=>{
  const {allowedTrackedSalesDocumentStatuses,changeTrackedSalesDocumentStatus}=require('../.test-build/domain/commercial-lifecycle.js');
  const quote={id:6,productName:'Widget',customerName:'Client',qty:3,unitPrice:100,total:300};
  const products=[{id:7,qty:8}];
  const {document,updatedProducts}=convertQuote(quote,'customer_order',[],products,106,'12/11/2026');
  assert.deepEqual(updatedProducts,products);
  assert.equal(document.status,'مؤكد');
  assert.throws(()=>convertQuote(quote,'customer_order',[document],products,107,'12/11/2026'),/already/);
  const order={...document,type:'customer_order'};
  assert.deepEqual(allowedTrackedSalesDocumentStatuses(order,false),['قيد التجهيز','ملغى']);
  const ready=changeTrackedSalesDocumentStatus(changeTrackedSalesDocumentStatus(order,'قيد التجهيز',false),'جاهز',false);
  assert.deepEqual(allowedTrackedSalesDocumentStatuses(ready,false),['ملغى']);
  assert.throws(()=>changeTrackedSalesDocumentStatus(ready,'مسلم',false));
  assert.equal(changeTrackedSalesDocumentStatus(ready,'مسلم',true).status,'مسلم');
});

test('quote discount and recorded line amounts survive all conversions without altering totals',()=>{
  const quote={id:192,productName:'Cable, Plug',customerName:'Client',qty:3.5,unitPrice:0,total:61.88,discountCentimes:500,
    lines:[{productId:7,productName:'Cable',qty:2.5,unitPrice:18.75,total:46.88},{productId:8,productName:'Plug',qty:1,unitPrice:20,total:20}]};
  const products=[{id:7,qty:10},{id:8,qty:5}];
  for(const kind of ['invoice','delivery','proforma','customer_order']){
    const {document}=convertQuote(quote,kind,[],products,77,'28/11/2026');
    assert.equal(document.total,61.88);
    assert.equal(document.discountCentimes,500);
    assert.deepEqual(document.lines,quote.lines);
  }
  const {discountCentimes,...legacy}=quote;
  const {document}=convertQuote(legacy,'invoice',[],products,78,'28/11/2026');
  assert.equal(document.total,61.88);
  assert.equal(Object.hasOwn(document,'discountCentimes'),false);
});

test('order document links use persisted lineage, independently suppress duplicates and never reopen cancelled orders',()=>{
  const {customerOrderLinks}=require('../.test-build/domain/commercial-lifecycle.js');
  const order={type:'customer_order',status:'مؤكد',sourceQuoteId:19};
  const invoice={type:'invoice',number:'FAC-1',sourceQuoteId:19};
  const unrelated={type:'delivery',number:'BL-2',sourceQuoteId:21};
  const delivery={type:'delivery',number:'BL-3',sourceQuoteId:19};
  assert.deepEqual(customerOrderLinks(order,[unrelated,invoice]),{invoice,delivery:undefined,canCreateDelivery:true,canCreateInvoice:false});
  assert.deepEqual(customerOrderLinks(order,[unrelated,invoice,delivery]),{invoice,delivery,canCreateDelivery:false,canCreateInvoice:false});
  assert.deepEqual(customerOrderLinks({...order,status:'ملغى'},[unrelated,invoice]),{invoice,delivery:undefined,canCreateDelivery:false,canCreateInvoice:false});
});

test('standalone order posts neither stock nor receivables until a downstream document, in both posting orders',()=>{
  const {customerOrderLinks}=require('../.test-build/domain/commercial-lifecycle.js');
  const {shouldSkipCommercialStock,planInvoiceStockDeduction}=require('../.test-build/domain/invoice-stock.js');
  const {includeInvoicedSales}=require('../.test-build/domain/activity-report.js');
  const {calculateCustomerBalances}=require('../.test-build/domain/customer-balances.js');
  const {applyPaymentToInvoice}=require('../.test-build/domain/payment-allocation.js');
  const {warehouseStock}=require('../.test-build/inventory.js');
  const draft={id:19,productName:'Cable',customerName:'Client',qty:1,unitPrice:26,total:25,discountCentimes:100,
    lines:[{productId:7,productName:'Cable',qty:1,unitPrice:26,total:26}]};
  const products=[{id:7,qty:8}];
  const date='2026-12-02', origin={sourceOrderId:19};
  const order=convertQuote(draft,'customer_order',[],products,19,date,false,origin).document;
  assert.equal(order.sourceQuoteId,undefined);
  assert.deepEqual(calculateCustomerBalances([order]),[]);
  for(const kinds of [['invoice','delivery'],['delivery','invoice']]){
    const unrelated=convertQuote({...draft,id:19},'delivery',[],products,44,date).document;
    const docs=[order,unrelated];
    const moves=[{id:'opening-7',productId:'7',warehouseId:'w1',kind:'opening',quantity:8,unitCost:12,createdAt:date}];
    assert.equal(customerOrderLinks(order,docs).delivery,undefined);
    assert.equal(warehouseStock(moves,'7','w1'),8);
    let snapshot=products;
    kinds.forEach((type,index)=>{
      const skip=shouldSkipCommercialStock(type,origin,docs,moves);
      assert.equal(skip,index===1);
      const result=convertQuote(draft,type,docs,snapshot,45+index,date,skip,origin);
      docs.push(result.document);
      snapshot=result.updatedProducts;
      if(!skip){
        const quantities=planInvoiceStockDeduction(result.document.lines,false);
        if(type==='invoice')snapshot=snapshot.map(p=>({...p,qty:p.qty-quantities.find(q=>q.productId===p.id).quantity}));
        movementsFor(result.document,quantities).forEach(move=>moves.push(move));
      }
      assert.equal(warehouseStock(moves,'7','w1'),7);
      assert.equal(snapshot[0].qty,7);
    });
    const {invoice,delivery,canCreateInvoice,canCreateDelivery}=customerOrderLinks(order,docs);
    assert.equal(canCreateInvoice,false);
    assert.equal(canCreateDelivery,false);
    assert.equal(delivery.sourceOrderId,19);
    assert.throws(()=>convertQuote(draft,'invoice',docs,snapshot,99,date,true,origin),/already/);
    const due=calculateCustomerBalances(docs)[0];
    assert.equal(due.totalCentimes,2500);
    const paid=applyPaymentToInvoice(invoice,1000).invoice;
    assert.equal(calculateCustomerBalances([paid])[0].outstandingCentimes,1500);
    const invoiceSales=includeInvoicedSales([],docs,moves);
    assert.equal(invoiceSales[0].total,25);
    assert.equal(invoiceSales[0].canRestock,true);
    assert.equal(invoiceSales[0].unitCost,12);
  }
  function movementsFor(document,quantities){
    return quantities.map(q=>({id:document.type+'-'+document.id+'-'+q.productId,productId:String(q.productId),
      warehouseId:'w1',kind:'sale',quantity:q.quantity,unitCost:12,createdAt:date}));
  }
});

test('linked document lookup keeps quote and standalone order histories separate',()=>{
  const {relatedCommercialDocuments}=require('../.test-build/domain/document-conversion.js');
  const docs=[
    {id:7,type:'delivery',sourceQuoteId:42,number:'BL-1'},
    {id:8,type:'invoice',sourceQuoteId:42,number:'FAC-1'},
    {id:42,type:'customer_order',sourceOrderId:42,number:'CMD-2'},
    {id:9,type:'invoice',sourceOrderId:42,number:'FAC-2'},
    {id:10,type:'invoice',number:'UNRELATED'},
  ];
  assert.deepEqual(relatedCommercialDocuments({sourceQuoteId:42},docs).map(d=>d.number),['BL-1','FAC-1']);
  assert.deepEqual(relatedCommercialDocuments(docs[0],docs,7).map(d=>d.number),['FAC-1']);
  assert.deepEqual(relatedCommercialDocuments(docs[3],docs,9).map(d=>d.number),['CMD-2']);
  assert.deepEqual(relatedCommercialDocuments(docs[4],docs,10),[]);
});
