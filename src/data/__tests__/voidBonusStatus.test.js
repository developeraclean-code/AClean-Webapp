import {expect,it,vi} from 'vitest';
import {voidBonus} from '../writes.js';
it('only voids a bonus in the status the user reviewed',async()=>{
 const matches=vi.fn().mockReturnThis();
 const builder={update:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis(),in:matches,select:vi.fn().mockReturnThis(),maybeSingle:vi.fn().mockResolvedValue({data:null,error:null})};
 const db={from:vi.fn().mockReturnValue(builder)};
 await voidBonus(db,'b','alasan','owner',false);expect(matches).toHaveBeenLastCalledWith('status',['PENDING','ELIGIBLE']);
 await voidBonus(db,'b','alasan','owner',true);expect(matches).toHaveBeenLastCalledWith('status',['PAID']);
});
