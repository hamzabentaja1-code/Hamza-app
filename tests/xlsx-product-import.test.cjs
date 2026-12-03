const test=require('node:test');
const assert=require('node:assert/strict');
const JSZip=require('jszip');
const {buildXlsx}=require('../.test-build/domain/xlsx-export');
const {readProductWorkbook}=require('../.test-build/domain/xlsx-product-import');
const {previewProductImport}=require('../.test-build/domain/product-import');

const sheet=(name,rows)=>({name,headers:['Nom','Référence','Code-barres','Prix vente DH','Quantité'],rows});
const unpack=base64=>readProductWorkbook(Buffer.from(base64,'base64'));

test('imports the first worksheet only, preserving text codes and honoring the existing duplicate preview',async()=>{
  const workbook=await buildXlsx([
    sheet('Produits',[['علبة & vis','003','00348890',23.55,4],['Duplicata','003','00348891',18,1],['En stock','EX','REF-2',9,1]]),
    sheet('Archives',[['Do not import','IGN','1',1,1]]),
  ]);
  const rows=unpack(workbook);
  const preview=previewProductImport(rows,[{reference:'ex'}]);
  assert.deepEqual(preview.accepted.map(({line,product})=>[line,product.name,product.reference,product.barcode,product.price,product.qty]),
    [[2,'علبة & vis','003','00348890',23.55,4]]);
  assert.deepEqual(preview.rejected,[{line:3,code:'duplicate'},{line:4,code:'duplicate'}]);
});

test('supports rich shared strings and reports original worksheet rows while excluding formulas',async()=>{
  const workbook=await JSZip.loadAsync(await buildXlsx([sheet('Produits',[])]),{base64:true});
  workbook.file('xl/sharedStrings.xml','<sst><si><r><t>Chevilles</t></r><r><t xml:space="preserve"> 6 mm</t></r></si></sst>');
  const xml=await workbook.file('xl/worksheets/sheet1.xml').async('string');
  workbook.file('xl/worksheets/sheet1.xml',xml.replace('</sheetData>',
    '<row r="8"><c r="A8" t="s"><v>0</v></c><c r="D8"><v>2.50</v></c></row>'+
    '<row r="10"><c r="A10" t="s"><v>0</v></c><c r="D10"><f>1+1</f><v>2</v></c></row></sheetData>'));
  const preview=previewProductImport(unpack(await workbook.generateAsync({type:'base64',compression:'DEFLATE'})),[]);
  assert.equal(preview.accepted[0].line,8);
  assert.equal(preview.accepted[0].product.name,'Chevilles 6 mm');
  assert.deepEqual(preview.rejected,[{line:10,code:'unsupported_text'}]);
});
