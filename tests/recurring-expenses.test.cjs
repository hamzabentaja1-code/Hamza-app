const test=require('node:test');
const assert=require('node:assert/strict');
const {advanceRecurringExpense,normalizeRecurringExpenses}=require('../.test-build/domain/recurring-expenses.js');

const schedule={id:1,title:'Rent',category:'Premises',amountCentimes:10000,frequency:'monthly',startDate:'2028-01-31',nextDue:'2028-01-31'};

test('monthly expenses preserve the anchor day after a short month',()=>{
  const february=advanceRecurringExpense(schedule,'2028-01-31');
  assert.equal(february.nextDue,'2028-02-29');
  assert.equal(advanceRecurringExpense(february,'2028-03-01').nextDue,'2028-03-31');
  assert.throws(()=>advanceRecurringExpense(february,'2028-02-28'));
});

test('weekly expenses cross year boundaries and invalid saved schedules are ignored',()=>{
  const weekly={...schedule,frequency:'weekly',startDate:'2026-12-29',nextDue:'2026-12-29'};
  assert.equal(advanceRecurringExpense(weekly,'2026-12-29').nextDue,'2027-01-05');
  assert.deepEqual(normalizeRecurringExpenses([weekly,{...weekly,id:2,amountCentimes:-1},weekly]),[weekly]);
});
