import { expect, it } from 'vitest';
import { dailyTeamMaterialSummary } from '../dailyTeamBonusMaterials.js';
const categories=[{id:'freon',label:'Freon',amount:20000,detection_keywords:['freon'],exclude_keywords:['pengisian']},{id:'kapasitor',label:'Kapasitor',amount:40000,detection_keywords:['kapasitor']}];
const group={jobs:[{id:'J1'},{id:'J2'}]};
const bases={J1:{resolved:true,materials_detail:JSON.stringify([{nama:'Freon R32'},{nama:'Kapasitor'}])},J2:{resolved:true,materials_detail:JSON.stringify([{nama:'Jasa pengisian freon'}])}};
it('shows an existing bonus once and leaves a different detected material as a suggestion',()=>{
 const rows=dailyTeamMaterialSummary(group,bases,[{id:'B1',order_id:'J1',bonus_type:'freon',status:'PENDING',total_amount:22000,team_members:['A','B']}],categories);
 expect(rows).toHaveLength(2);expect(rows[0]).toMatchObject({id:'B1',amount:22000,saved:true});expect(rows[1]).toMatchObject({category:'kapasitor',status:'DETECTED',saved:false});
});
it('keeps voided records visible rather than automatically suggesting them again',()=>{
 const rows=dailyTeamMaterialSummary(group,bases,[{id:'B2',order_id:'J1',bonus_type:'freon',status:'VOID',total_amount:20000}],categories);
 expect(rows.filter(row=>row.category==='freon')).toEqual([expect.objectContaining({status:'VOID',saved:true})]);
});
it('never guesses from an unresolved shared invoice',()=>{
 expect(dailyTeamMaterialSummary(group,{J1:{resolved:false,materials_detail:'[]'}},[],categories)).toEqual([]);
});
it('does not suggest new material bonuses for excluded jobs but preserves saved records',()=>{
 const excludedGroup={jobs:[{id:'J1',excluded:true}]};
 expect(dailyTeamMaterialSummary(excludedGroup,bases,[],categories)).toEqual([]);
 const saved=[{id:'B1',order_id:'J1',bonus_type:'freon',status:'PENDING',total_amount:20000}];
 expect(dailyTeamMaterialSummary(excludedGroup,bases,saved,categories)).toEqual([expect.objectContaining({id:'B1',saved:true})]);
});
