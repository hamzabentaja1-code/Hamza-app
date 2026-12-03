import {Unzip,UnzipInflate,strFromU8} from 'fflate';
import {SaxesParser} from 'saxes';

export type ProductImportRow={line:number;cells:string[];unsupported?:boolean};
export const MAX_PRODUCT_XLSX_BYTES=2*1024*1024;
export const MAX_PRODUCT_IMPORT_ROWS=2000;
const MAX_EXPANDED=8*1024*1024;
const MAX_CELL=10_000;
const invalid=()=>new Error('product_import_xlsx');
const oversized=()=>new Error('product_import_xlsx_size');
const rowsLimit=()=>new Error('product_import_too_many_rows');
const main='xl/workbook.xml', rels='xl/_rels/workbook.xml.rels', strings='xl/sharedStrings.xml';
const worksheet=/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/;

/** Read XML parts only. Never write archive paths to disk or resolve a remote relationship. */
function archiveParts(data:Uint8Array,keep:(name:string)=>boolean){
  const parts=new Map<string,string>();
  let entries=0,total=0,open=0;
  const unzip=new Unzip(file=>{
    if(++entries>256)throw oversized();
    if(!keep(file.name))return;
    if(file.originalSize!==undefined&&file.originalSize>MAX_EXPANDED)throw oversized();
    if(parts.has(file.name)||open)throw invalid();
    open++;
    let size=0;
    const chunks:Uint8Array[]=[];
    file.ondata=(error,chunk,final)=>{
      if(error)throw invalid();
      size+=chunk.length;
      total+=chunk.length;
      if(total>MAX_EXPANDED)throw oversized();
      if(chunk.length)chunks.push(chunk);
      if(!final)return;
      if(file.originalSize!==undefined&&file.originalSize!==size)throw invalid();
      const bytes=new Uint8Array(size);
      let offset=0;
      for(const item of chunks){bytes.set(item,offset);offset+=item.length;}
      const xml=strFromU8(bytes);
      if(xml.includes('\uFFFD'))throw invalid();
      parts.set(file.name,xml);
      open--;
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for(let i=0;i<data.length;i+=4096)unzip.push(data.subarray(i,i+4096),i+4096>=data.length);
  if(open)throw invalid();
  return parts;
}

const local=(name:string)=>name.slice(name.lastIndexOf(':')+1);
function xml(
  source:string|undefined,root:string,
  start:(name:string,attrs:Record<string,string>,stack:readonly string[])=>void,
  content?:(value:string,stack:readonly string[])=>void,
  end?:(name:string)=>void,
){
  if(!source)throw invalid();
  const stack:string[]=[];
  const parser=new SaxesParser();
  parser.on('doctype',()=>{throw invalid();});
  parser.on('error',()=>{throw invalid();});
  parser.on('opentag',tag=>{
    const name=local(tag.name);
    if(!stack.length&&name!==root||stack.length>=32)throw invalid();
    stack.push(name);
    start(name,tag.attributes,stack);
  });
  parser.on('text',value=>content?.(value,stack));
  parser.on('cdata',value=>content?.(value,stack));
  parser.on('closetag',()=>{end?.(stack.pop()!);});
  parser.write(source).close();
}

function sheetPart(workbook:string|undefined,relationships:string|undefined){
  let firstId='';
  xml(workbook,'workbook',(name,attrs,stack)=>{
    if(!firstId&&name==='sheet'&&stack.length===3&&stack[1]==='sheets'){
      firstId=Object.entries(attrs).find(([key])=>key.endsWith(':id'))?.[1]??'';
      if(!firstId)throw invalid();
    }
  });
  if(!firstId)throw invalid();
  let part='';
  xml(relationships,'Relationships',(name,attrs,stack)=>{
    if(name!=='Relationship'||stack.length!==2||attrs.Id!==firstId)return;
    if(part||attrs.TargetMode&&attrs.TargetMode!=='Internal'||!attrs.Type?.endsWith('/worksheet'))throw invalid();
    const target=attrs.Target??'';
    part=target.startsWith('/')?target.slice(1):'xl/'+target;
    if(!worksheet.test(part))throw invalid();
  });
  if(!part)throw invalid();
  return part;
}

function sharedText(source:string|undefined){
  if(source===undefined)return [];
  const result:string[]=[];
  let value='';
  xml(source,'sst',name=>{if(name==='si')value='';},(text,stack)=>{
    const tail=stack.join('/');
    if(tail!=='sst/si/t'&&tail!=='sst/si/r/t')return;
    value+=text;
    if(value.length>MAX_CELL)throw oversized();
  },name=>{
    if(name!=='si')return;
    result.push(value);
    if(result.length>(MAX_PRODUCT_IMPORT_ROWS+1)*40)throw oversized();
  });
  return result;
}

export function readProductWorkbook(data:Uint8Array):ProductImportRow[]{
  if(data.length>MAX_PRODUCT_XLSX_BYTES)throw oversized();
  if(data.length<4||data[0]!==0x50||data[1]!==0x4b||data[2]!==3||data[3]!==4)throw invalid();
  const metadata=archiveParts(data,name=>name===main||name===rels);
  const part=sheetPart(metadata.get(main),metadata.get(rels));
  const sheets=archiveParts(data,name=>name===part||name===strings);
  const dictionary=sharedText(sheets.get(strings));
  const rows:ProductImportRow[]=[];
  let row:ProductImportRow|undefined,lastLine=0;
  const seenColumns=new Set<number>();
  let cell:{col:number;type:string;binaryValue:string;textValue:string;formula:boolean}|undefined;
  xml(sheets.get(part),'worksheet',(name,attrs,stack)=>{
    if(name==='row'&&stack.length===3&&stack[1]==='sheetData'){
      const line=attrs.r===undefined?lastLine+1:Number(attrs.r);
      if(!Number.isSafeInteger(line)||line<=lastLine||line>1_048_576)throw invalid();
      row={line,cells:[]};lastLine=line;seenColumns.clear();
    }else if(name==='c'&&row&&stack.length===4){
      const ref=/^([A-Z]{1,3})([1-9][0-9]*)$/.exec(attrs.r??'');
      if(!ref||Number(ref[2])!==row.line)throw invalid();
      const col=[...ref[1]].reduce((sum,letter)=>sum*26+letter.charCodeAt(0)-64,0)-1;
      if(seenColumns.has(col))throw invalid();
      seenColumns.add(col);
      cell={col,type:attrs.t??'n',binaryValue:'',textValue:'',formula:false};
    }else if(name==='f'&&cell&&stack.length===5)cell.formula=true;
  },(value,stack)=>{
    if(!cell)return;
    if(stack.length===5&&stack[4]==='v')cell.binaryValue+=value;
    else if(stack[4]==='is'&&(stack.length===6&&stack[5]==='t'||stack.length===7&&stack[5]==='r'&&stack[6]==='t'))cell.textValue+=value;
    if(cell.binaryValue.length>MAX_CELL||cell.textValue.length>MAX_CELL)throw oversized();
  },name=>{
    if(name==='c'&&cell&&row){
      const {col,type,binaryValue,textValue,formula}=cell;
      let value='';
      if(formula||type==='e'||type==='d'||type==='b')row.unsupported=true;
      else if(type==='inlineStr')value=textValue;
      else if(type==='s'){
        const index=Number(binaryValue);
        if(!/^\d+$/.test(binaryValue)||dictionary[index]===undefined)throw invalid();
        value=dictionary[index];
      }else if(type==='n'&&binaryValue){
        if(!/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(binaryValue)||!Number.isFinite(Number(binaryValue)))throw invalid();
        value=String(Number(binaryValue));
      }else if(type==='str')value=binaryValue;
      else if(type!=='n')row.unsupported=true;
      if(col>=40){if(value.trim())row.unsupported=true;}
      else if(value.trim()){
        while(row.cells.length<=col)row.cells.push('');
        row.cells[col]=value.trim();
      }
      cell=undefined;
    }else if(name==='row'&&row){
      if(row.cells.some(Boolean)||row.unsupported)rows.push(row);
      if(rows.length>MAX_PRODUCT_IMPORT_ROWS+1)throw rowsLimit();
      row=undefined;
    }
  });
  return rows;
}
