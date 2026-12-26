import { expect, it } from 'vitest';
import { historicalHppSuggestion } from '../dailyTeamHistoricalHpp.js';
const usage={order_id:'J1',inventory_code:'P',inventory_name:'Pipa',type:'usage',qty:-4,unit_cost:10000};
it('uses historic transaction cost and net quantity, without double-counting a linked stock receipt',()=>{
 const result=historicalHppSuggestion({jobId:'J1',transactions:[usage,{...usage,type:'adjustment',qty:1,unit_cost:null}],expenses:[{order_id:'J1',stock_linked_at:'2026-11-01',amount:30000}]});
 expect(result).toMatchObject({available:true,total:30000,requiresReview:true});
});
it('adds an approved direct material expense once',()=>{
 const result=historicalHppSuggestion({jobId:'J1',transactions:[usage],expenses:[{order_id:'J1',approval_status:'APPROVED',amount:15000,stock_linked_at:null}]});
 expect(result.total).toBe(55000);
});
it.each([
 [{...usage,unit_cost:null}],
 [usage,{...usage,unit_cost:12000}],
 [{...usage,order_id:'J2'}],
])('does not guess when costs, prices or job links are unclear',transactions=>{
 expect(historicalHppSuggestion({jobId:'J1',transactions}).available).toBe(false);
});
it('does not infer zero cost from absence of records or a pending receipt',()=>{
 expect(historicalHppSuggestion({jobId:'J1'}).available).toBe(false);
 expect(historicalHppSuggestion({jobId:'J1',transactions:[usage],expenses:[{order_id:'J1',approval_status:'PENDING_APPROVAL',amount:1000}]}).available).toBe(false);
});

it('marks incomplete recorded stock or a pending receipt as blocking current-price fallback',()=>{
 expect(historicalHppSuggestion({jobId:'J1',transactions:[{...usage,unit_cost:null}]})).toMatchObject({available:false,blocksCurrentEstimate:true});
 expect(historicalHppSuggestion({jobId:'J1',expenses:[{order_id:'J1',approval_status:'PENDING_APPROVAL',amount:1000}]})).toMatchObject({available:false,blocksCurrentEstimate:true});
 expect(historicalHppSuggestion({jobId:'J1'}).blocksCurrentEstimate).toBeUndefined();
});
