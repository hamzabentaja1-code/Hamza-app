const test = require('node:test');
const assert = require('node:assert/strict');
const {buildPdfDocumentHtml,escapePdfHtml,formatPdfAmount,formatPdfProductLine} = require('../.test-build/pdf-document.js');
const {EMPTY_COMPANY_PROFILE} = require('../.test-build/company-profile.js');

const input = (changes={}) => ({
  language:'AR',
  companyProfile:{...EMPTY_COMPANY_PROFILE},
  title:'فاتورة',
  customerName:'زبون',
  date:'15/11/2026',
  lines:['قاطع كهربائي × 2 — 120.00 DH'],
  total:120,
  ...changes,
});

test('Arabic PDF output declares RTL Arabic text and readable line direction', () => {
  const html=buildPdfDocumentHtml(input());
  assert.match(html,/<html lang="ar" dir="rtl">/);
  assert.match(html,/font-family:"Noto Naskh Arabic", "Noto Sans Arabic", Arial, sans-serif/);
  assert.match(html,/<p class="line" dir="auto">قاطع كهربائي/);
  assert.match(html,/الزبون: زبون/);
  assert.match(html,/المجموع: <bdi dir="ltr" class="total-amount">120\.00 DH<\/bdi>/);
});

test('French PDF output declares LTR and uses French labels', () => {
  const html=buildPdfDocumentHtml(input({language:'FR',title:'Facture',customerName:'Client'}));
  assert.match(html,/<html lang="fr" dir="ltr">/);
  assert.match(html,/text-align:left/);
  assert.match(html,/Client: Client/);
  assert.match(html,/Total: 120,00 DH/);
  assert.match(html,/Merci pour votre confiance/);
});

test('PDF text and company metadata are escaped instead of interpreted as HTML', () => {
  const html=buildPdfDocumentHtml(input({
    title:'<script>alert("x")</script>',
    customerName:'A&B',
    lines:['<img src=x onerror=alert(1)>'],
    companyProfile:{...EMPTY_COMPANY_PROFILE,name:'<HamZa>',phone:'"onclick="bad"'},
  }));
  assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('A&amp;B'));
  assert.ok(html.includes('&lt;HamZa&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img src=x'));
});

test('logo is optional and escaped as an attribute when supplied', () => {
  const withoutLogo=buildPdfDocumentHtml(input());
  const withLogo=buildPdfDocumentHtml(input({companyProfile:{...EMPTY_COMPANY_PROFILE,logoData:'data:image/png;base64,AA" onerror="x'}}));
  assert.ok(!withoutLogo.includes('<img'));
  assert.ok(withLogo.includes('src="data:image/png;base64,AA&quot; onerror=&quot;x"'));
});

test('HTML escaping covers ampersands, quotes, apostrophes, and angle brackets', () => {
  assert.equal(escapePdfHtml(`&<>"'`),'&amp;&lt;&gt;&quot;&#39;');
});

test('product catalog PDF can include saved photos and escapes product text', () => {
  const html=buildPdfDocumentHtml(input({
    title:'لائحة المنتجات',
    imageRows:[{text:'قاطع <A> • 2 DH',imageData:'data:image/jpeg;base64,AA=='},{text:'بدون صورة',imageData:'file:///private/photo.jpg'}],
    includeImages:true,
  }));
  assert.match(html,/data:image\/jpeg;base64,AA==/);
  assert.match(html,/قاطع &lt;A&gt; • 2 DH/);
  assert.match(html,/بدون صورة/);
  assert.doesNotMatch(html,/file:\/\/\/private/);
  assert.match(html,/class="image-row has-photo"/);
});

test('catalog PDF without photos omits photo markup', () => {
  const html=buildPdfDocumentHtml(input({
    imageRows:[{text:'Produit',imageData:'data:image/jpeg;base64,AA=='}],
    includeImages:false,
  }));
  assert.doesNotMatch(html,/class="image-row"/);
  assert.doesNotMatch(html,/data:image\/jpeg/);
});
test('shared PDF styles apply a validated accent and append escaped custom fields',()=>{
  const html=buildPdfDocumentHtml(input({companyProfile:{...EMPTY_COMPANY_PROFILE,pdfTemplateStyle:'framed',pdfAccentColor:'#123ABC',pdfCustomFields:'Référence: <ABC>\nGarantie: 1 an'}}));
  assert.match(html,/<body class="framed">/);assert.match(html,/border:2px solid #123ABC/);
  assert.match(html,/Référence: &lt;ABC&gt;/);assert.match(html,/Garantie: 1 an/);assert.doesNotMatch(html,/Référence: <ABC>/);
  const compact=buildPdfDocumentHtml(input({companyProfile:{...EMPTY_COMPANY_PROFILE,pdfTemplateStyle:'compact'}}));
  assert.match(compact,/<body class="compact">/);
});

test('PDF includes optional payment terms and document note as safely escaped footer text',()=>{
  const html=buildPdfDocumentHtml(input({language:'FR',companyProfile:{...EMPTY_COMPANY_PROFILE,paymentTerms:'Paiement sous 15 jours',documentNote:'Garantie < 1 an & accessoires'}}));
  assert.match(html,/Conditions de paiement:<\/strong> Paiement sous 15 jours/);
  assert.match(html,/Garantie &lt; 1 an &amp; accessoires/);
  assert.doesNotMatch(html,/Garantie < 1 an/);
});

test('document photos keep non-photo rows and an empty photo selection keeps the original text',()=>{
  const text='Solde restant : 20 DH';
  const html=buildPdfDocumentHtml(input({lines:['Article',text],imageRows:[{text:'Article',imageData:'data:image/png;base64,AA=='},{text}],includeImages:true}));
  assert.match(html,/class="image-row has-photo"/);
  assert.match(html,/Solde restant : 20 DH/);
  assert.match(buildPdfDocumentHtml(input({lines:[text],imageRows:[],includeImages:true})),/Solde restant : 20 DH/);
});

test('applies overrides to the selected document kind in both photo and plain exports', () => {
  const companyProfile = {
    ...EMPTY_COMPANY_PROFILE, pdfTemplateStyle: 'compact', pdfCustomFields: 'Champ général',
    pdfDocumentTemplates: {
      quote: {style: 'framed', customFields: 'ضمان < سنة'},
      invoice: {customFields: ''},
      delivery: {style: 'classic'},
    },
  };
  const args = {companyProfile, documentKind: 'quote', imageRows: [{text: 'Article', imageData: 'data:image/png;base64,AA=='}]};
  for (const includeImages of [true, false]) {
    const html = buildPdfDocumentHtml(input({...args, includeImages}));
    assert.match(html, /<body class="framed">/);
    assert.match(html, /ضمان &lt; سنة/);
    assert.doesNotMatch(html, /Champ général/);
    assert.equal(html.includes('data:image/png;base64,AA=='), includeImages);
  }
  const invoice = buildPdfDocumentHtml(input({companyProfile, documentKind: 'invoice', language: 'FR'}));
  assert.match(invoice, /<body class="compact">/);
  assert.doesNotMatch(invoice, /<p class="custom-field"/);
  const delivery = buildPdfDocumentHtml(input({companyProfile, documentKind: 'delivery'}));
  assert.match(delivery, /<body class="classic">/);
  assert.match(delivery, /Champ général/);
  const other = buildPdfDocumentHtml(input({companyProfile}));
  assert.match(other, /<body class="compact">/);
  assert.match(other, /Champ général/);
});

test('six-item bon de sortie keeps TTC, product details and stock in both photo modes', () => {
  const f = require('./fixtures/bon-de-sortie.json');
  const {convertQuote} = require('../.test-build/domain/document-conversion.js');
  const {planInvoiceStockDeduction} = require('../.test-build/domain/invoice-stock.js');
  const lines = f.lines.map(line=>({...line,total:line.unitPrice*line.qty}));
  const total = lines.reduce((sum,item)=>sum+Math.round(item.total*100),0);
  assert.equal(total,f.expectedTotalCentimes);
  const quote={id:51,productName:lines[0].productName,customerName:f.customerName,qty:1,unitPrice:lines[0].unitPrice,total:total/100,lines};
  const stock = lines.map(line=>({id:line.productId,qty:f.stockBefore}));
  const {document,updatedProducts}=convertQuote(quote,'delivery',[],stock,81,f.date);
  assert.deepEqual(updatedProducts.map(i=>i.qty),[138,149,144,50,146,146]);
  assert.deepEqual(planInvoiceStockDeduction(document.lines,true),[]);
  assert.deepEqual(convertQuote(quote,'invoice',[document],updatedProducts,82,f.date).updatedProducts,updatedProducts);
  assert.throws(()=>convertQuote(quote,'delivery',[document],stock,81,f.date));
  assert.equal(document.number,'BL-81');
  for(const language of ['FR','AR']){
    const text=document.lines.map(line=>formatPdfProductLine(line,language));
    const imageRows=text.map((value,index)=>({text:value,imageData:index<2?'data:image/png;base64,AA==':undefined}));
    const args=input({language,documentKind:'delivery',title:'Bon de sortie BL-81',customerName:f.customerName,date:document.date,total:document.total,lines:text,imageRows});
    for(const includeImages of [true,false]){
      const html=buildPdfDocumentHtml({...args,includeImages});
      assert.equal((html.match(/<img /g)||[]).length,includeImages?2:0);
      assert.match(html,/13pt/);
      assert.match(html,/Bon de sortie BL-81/);
      assert.match(html,/15\/10\/2026/);
      for(const row of text)assert.ok(html.includes(escapePdfHtml(row)));
      assert.ok(html.includes(language==='FR'?'2\u202f390,00 DH':'2390.00 DH'));
      assert.doesNotMatch(html,/TVA/);
    }
  }
  assert.equal(formatPdfAmount(-12345.678,'FR'),'-12\u202f345,68');
});

test('Arabic and French discounted quote and invoice PDF variants explain the final total',()=>{
  const {formatPdfDiscountLines}=require('../.test-build/pdf-document.js');
  for(const language of ['FR','AR'])for(const documentKind of ['quote','invoice'])for(const includeImages of [false,true]){
    const products=[{productName:'Cable',qty:2.5,unitPrice:18.75,total:46.88},{productName:'Plug',qty:1,unitPrice:20,total:20}];
    const lines=[...products.map(row=>formatPdfProductLine(row,language)),...formatPdfDiscountLines(61.88,500,language)];
    const imageRows=lines.map((text,index)=>({text,...(index===0?{imageData:'data:image/png;base64,AA=='}:{})}));
    const html=buildPdfDocumentHtml(input({language,documentKind,lines,imageRows,includeImages,total:61.88}));
    assert.match(html,language==='FR'?/Sous-total avant remise : 66,88 DH/:/المجموع قبل التخفيض: 66\.88 DH/);
    assert.match(html,language==='FR'?/Remise : 5,00 DH/:/التخفيض: 5\.00 DH/);
    assert.match(html,language==='FR'?/Total: 61,88 DH/:/المجموع: <bdi dir="ltr" class="total-amount">61\.88 DH<\/bdi>/);
    assert.equal(html.includes('data:image/png;base64'),includeImages);
  }
  for(const value of [undefined,0,-500,NaN,5.5])assert.deepEqual(formatPdfDiscountLines(61.88,value,'FR'),[]);
});

test('commercial print and share render the same A4 PDF and use separate native actions',async()=>{
  const {outputCommercialPdf}=require('../.test-build/pdf-document.js');
  const uri='file:///test/document.pdf';
  const calls=[];
  const port={
    makeFile:async options=>{calls.push(['make',options]);return {uri};},
    openPrint:async options=>calls.push(['print',options]),
    openView:async value=>{calls.push(['view',value]);return true;},
    canShare:async()=>{calls.push(['canShare']);return true;},
    openShare:async(...args)=>calls.push(['share',...args]),
  };
  const doc=input({documentKind:'delivery',language:'FR',title:'Bon de sortie BL-81',includeImages:true,imageRows:[{text:'Article',imageData:'data:image/png;base64,AA=='}]});
  assert.deepEqual(await outputCommercialPdf(doc,'print',port),{uri,opened:true});
  assert.deepEqual(calls,[['make',{html:buildPdfDocumentHtml(doc),width:595,height:842}],['print',{uri}]]);
  const printOptions=calls[0][1];
  calls.length=0;
  assert.deepEqual(await outputCommercialPdf(doc,'view',port),{uri,opened:true});
  assert.deepEqual(calls,[['make',printOptions],['view',uri]]);
  calls.length=0;
  assert.deepEqual(await outputCommercialPdf(doc,'share',port),{uri,opened:true});
  assert.deepEqual(calls,[['make',printOptions],['canShare'],['share',uri,{mimeType:'application/pdf',dialogTitle:doc.title}]]);
});

test('missing Android sharing or a native error does not trigger another action',async()=>{
  const {outputCommercialPdf}=require('../.test-build/pdf-document.js');
  const uri='file:///test/document.pdf';
  const against={
    makeFile:async()=>({uri}),openPrint:async()=>{throw new Error('native print error');},
    openView:async()=>false,canShare:async()=>false,openShare:async()=>assert.fail('unexpected sharing'),
  };
  assert.deepEqual(await outputCommercialPdf(input(),'share',against),{uri,opened:false});
  assert.deepEqual(await outputCommercialPdf(input(),'view',against),{uri,opened:false});
  await assert.rejects(outputCommercialPdf(input(),'print',against),/native print error/);
});
