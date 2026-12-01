import {isValidIsoDate} from './document-conversion';

export type RecurringExpense = {
  id:number;
  title:string;
  amountCentimes:number;
  category:string;
  frequency:'weekly'|'monthly';
  startDate:string;
  nextDue:string;
};

export function normalizeRecurringExpenses(value:unknown):RecurringExpense[]{
  if(!Array.isArray(value))return [];
  const seen=new Set<number>();
  return value.filter((item):item is RecurringExpense=>{
    if(!item||typeof item!=='object'||!Number.isSafeInteger(item.id)||item.id<=0||seen.has(item.id)||
      typeof item.title!=='string'||!item.title.trim()||
      !Number.isSafeInteger(item.amountCentimes)||item.amountCentimes<=0||typeof item.category!=='string'||
      !['weekly','monthly'].includes(item.frequency)||typeof item.startDate!=='string'||!isValidIsoDate(item.startDate)||
      typeof item.nextDue!=='string'||!isValidIsoDate(item.nextDue)||item.nextDue<item.startDate)return false;
    seen.add(item.id);
    return true;
  });
}

export function advanceRecurringExpense(schedule:RecurringExpense,today:string):RecurringExpense{
  if(!isValidIsoDate(today)||!isValidIsoDate(schedule.nextDue)||!isValidIsoDate(schedule.startDate)||schedule.nextDue>today){
    throw new Error('موعد المصروف المتكرر مازال ما وصل.');
  }
  const due=new Date(schedule.nextDue+'T00:00:00Z');
  if(schedule.frequency==='weekly')due.setUTCDate(due.getUTCDate()+7);
  else{
    const anchor=Number(schedule.startDate.slice(-2));
    due.setUTCMonth(due.getUTCMonth()+1,1);
    const endOfMonth=new Date(due.getTime());
    endOfMonth.setUTCMonth(endOfMonth.getUTCMonth()+1,0);
    due.setUTCDate(Math.min(anchor,endOfMonth.getUTCDate()));
  }
  return {...schedule,nextDue:due.toISOString().slice(0,10)};
}

export function localCalendarDate(date:Date):string{
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}
