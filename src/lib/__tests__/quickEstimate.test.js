import { describe, it, expect } from 'vitest';
import { calculateInstallEstimate, calculatePipeReplacementEstimate, calculateManualEstimate, calculateCleaningEstimate, cleaningGroupError, manualEstimateItemError, mixedInstallGroupError } from '../quickEstimate.js';
import { referenceInstall } from './fixtures/quickEstimateReference.js';
import { QUICK_ESTIMATE_TERMS, QUICK_ESTIMATE_SPAREPART_TERMS, QUICK_ESTIMATE_OTHER_SERVICE_TERMS, QUICK_ESTIMATE_CLEANING_TERMS, estimateTermLines, estimateTermParts, quickEstimateTermsFor } from '../quickEstimateTerms.js';
describe('Quick estimate, verified public pricing 2026-11-28',()=>{
  it('matches original calculator across 2304 installation combinations',()=>{
    let count=0;
    for(const [pk,tier] of [['1','1'],['2','2'],['2.5','3']]) for(const qty of [1,3,10]) for(const workType of ['new','move']) for(let mask=0;mask<32;mask++) for(let freon=0;freon<4;freon++) {
      const g={pk,qty,pipeMeters:4.5,cableMeters:5.5,usePipe:!!(mask&1),useCable:!!(mask&2),vacuum:!!(mask&4),bracket:!!(mask&8),ductTape:!!(mask&16),freonTopup:!!(freon&1),freonFlush:!!(freon&2)};
      const expected=referenceInstall(workType==='new'?'pasang':'bongkar', {'.g-pk':{value:tier},'.g-qty':{value:qty},'.g-pipa':{value:g.pipeMeters},'.g-kabel':{value:g.cableMeters},'.g-pipa-on':{checked:g.usePipe},'.g-kabel-on':{checked:g.useCable},'.g-vacum':{checked:g.vacuum},'.g-breket':{checked:g.bracket},'.g-duct':{checked:g.ductTape},'.g-freon':{checked:g.freonTopup},'.g-kuras':{checked:g.freonFlush}});
      expect(calculateInstallEstimate({groups:[g],workType}).total).toBe(expected); count++;
    }
    expect(count).toBe(2304);
  });
  it('calculates three removals and one installation without multiplying materials by removals',()=>{
    const group={pk:'1',removeQty:3,installQty:1,installKind:'reinstall',pipeMeters:4,cableMeters:5,usePipe:true,useCable:true,vacuum:true,bracket:true,ductTape:true};
    const estimate=calculateInstallEstimate({groups:[group],workType:'mixed'});
    expect(estimate.rows.find(row=>row.label.startsWith('Jasa Bongkar'))).toMatchObject({qty:3,total:450000});
    expect(estimate.rows.find(row=>row.label.startsWith('Jasa Pasang Kembali'))).toMatchObject({qty:1,total:400000});
    expect(estimate.rows.find(row=>row.label.startsWith('Pipa AC'))).toMatchObject({qty:4,total:600000});
    expect(estimate.total).toBe(1845000);
    expect(estimate.units).toBe(1);
    expect(calculateInstallEstimate({groups:[{...group,installQty:0}],workType:'mixed'})).toMatchObject({total:450000,units:0});
  });
  it('calculates company cleaning per AC group and adds manual items only once',()=>{
    const groups=[
      {name:'Lantai 2',acType:'AC Split 0.5–1 PK',service:'standard',qty:8,unitPrice:125000},
      {name:'Ruang Meeting',acType:'AC Cassette 2–2.5 PK',service:'deep',qty:2,unitPrice:350000},
    ];
    const manualItems=[{label:' Transport dan parkir ',qty:1,unit:'paket',unitPrice:150000}];
    const estimate=calculateCleaningEstimate({groups,manualItems});
    expect(estimate).toMatchObject({total:1850000,units:10});
    expect(estimate.rows[0]).toMatchObject({qty:8,unitPrice:125000,total:1000000,groupTitle:'Lantai 2'});
    expect(estimate.rows[1]).toMatchObject({qty:2,total:700000,groupTitle:'Ruang Meeting'});
    expect(estimate.rows[2]).toMatchObject({label:'Transport dan parkir',qty:1,total:150000,groupTitle:'Item Manual'});
    expect(calculateCleaningEstimate({groups:[{...groups[0],qty:16}],manualItems}).total).toBe(2150000);
    expect(QUICK_ESTIMATE_CLEANING_TERMS).toContain('SERVICE CLEANING AC PERUSAHAAN');
  });
  it('rejects incomplete cleaning groups before export',()=>{
    const group={name:'',acType:'AC Split 0.5–1 PK',service:'standard',qty:1,unitPrice:''};
    expect(cleaningGroupError(group)).toBeTruthy();
    expect(cleaningGroupError({...group,unitPrice:125000,qty:0})).toBeTruthy();
    expect(cleaningGroupError({...group,unitPrice:125000,qty:1.5})).toBeTruthy();
    expect(cleaningGroupError({...group,unitPrice:-1})).toBeTruthy();
    expect(cleaningGroupError({...group,unitPrice:125000})).toBe('');
    expect(calculateCleaningEstimate({groups:[group]})).toEqual({rows:[],total:0,units:0});
  });
  it('adds manual installation items once, independent of AC unit count and work type',()=>{
    const group={pk:'1',qty:3,removeQty:3,installQty:1,installKind:'reinstall',pipeMeters:4,cableMeters:5,usePipe:true,useCable:true,vacuum:true,bracket:true,ductTape:true};
    const manualItems=[{label:'  Pipa drain tambahan  ',qty:2.5,unit:'m',unitPrice:40000}];
    for (const workType of ['new','move','mixed']) {
      const base=calculateInstallEstimate({groups:[group],workType});
      const result=calculateInstallEstimate({groups:[group],workType,manualItems});
      expect(result.total-base.total).toBe(100000);
      expect(result.rows.at(-1)).toMatchObject({label:'Pipa drain tambahan',qty:2.5,unit:'m',unitPrice:40000,total:100000});
      expect(result.units).toBe(base.units);
    }
    expect(calculateInstallEstimate({groups:[group],workType:'new',manualItems:[{...manualItems[0],unitPrice:''}]}).total)
      .toBe(calculateInstallEstimate({groups:[group],workType:'new'}).total);
  });
  it('carries each optional unit name into its own work rows without changing prices',()=>{
    const groups=[
      {name:'  Ruang Tamu (AC#1)  ',pk:'1',qty:1},
      {name:'Ruang Living (AC#2)',pk:'2',qty:1},
    ];
    for (const workType of ['new','move','mixed']) {
      const input=workType === 'mixed' ? groups.map(group=>({...group,removeQty:1,installQty:1,installKind:'reinstall'})) : groups;
      const named=calculateInstallEstimate({groups:input,workType});
      const unnamed=calculateInstallEstimate({groups:input.map(({name, ...group})=>group),workType});
      expect(named.total).toBe(unnamed.total);
      expect(named.rows.some(row=>row.label.includes('1 PK · Ruang Tamu (AC#1)'))).toBe(true);
      expect(named.rows.some(row=>row.label.includes('2 PK · Ruang Living (AC#2)'))).toBe(true);
      expect(named.rows.every(row=>row.label.includes('Ruang Tamu') !== row.label.includes('Ruang Living'))).toBe(true);
      expect(named.rows.filter(row=>row.groupTitle).map(row=>row.groupTitle)).toEqual(['Ruang Tamu (AC#1)','Ruang Living (AC#2)']);
    }
    expect(calculateInstallEstimate({groups:[{pk:'1',qty:1}],workType:'new'}).rows[0]).toMatchObject({groupTitle:'Tipe AC #1',groupDetail:'Tipe AC #1 · 1 PK'});
    expect(calculateInstallEstimate({groups:[],workType:'new',manualItems:[{label:'Extra',qty:1,unit:'pcs',unitPrice:1000}]}).rows[0]).toMatchObject({groupTitle:'Item Manual',groupDetail:'Material & jasa tambahan'});
  });
  it('supports separate new-install price, multiple PK groups and validates each operation count',()=>{
    const group={pk:'2.5',removeQty:3,installQty:1,installKind:'new'};
    const fresh=calculateInstallEstimate({groups:[group],workType:'mixed'});
    const reused=calculateInstallEstimate({groups:[{...group,installKind:'reinstall'}],workType:'mixed'});
    expect(fresh.total-reused.total).toBe(50000);
    expect(mixedInstallGroupError(group)).toBe('');
    expect(mixedInstallGroupError({...group,removeQty:0,installQty:0})).toBeTruthy();
    expect(mixedInstallGroupError({...group,removeQty:1.5})).toBeTruthy();
    expect(mixedInstallGroupError({...group,installQty:''})).toBeTruthy();
    expect(mixedInstallGroupError({...group,installKind:'unknown'})).toBeTruthy();
  });
  it('keeps pipe material/manual/freon amounts independent of AC unit count',()=>{
    const selected={pipe1:{enabled:true,qty:4},cable15:{enabled:true,qty:4},ductGlue:{enabled:true,qty:1},freon:['smallTopup','largeFlush']};
    const manualItems=[{label:'Extra',qty:2.5,unit:'m',unitPrice:30000}];
    expect(calculatePipeReplacementEstimate({units:1,selected,manualItems}).total).toBe(2685000);
    expect(calculatePipeReplacementEstimate({units:4,selected,manualItems}).total).toBe(3285000);
  });
  it('multiplies each selected pipe Freon option by its own QTY',()=>{
    const selected={freon:['smallTopup','largeFlush'],freonQty:{smallTopup:3,largeFlush:2}};
    const result=calculatePipeReplacementEstimate({units:1,selected});
    expect(result.rows.find(row=>row.label.includes('0,5–1,5 PK'))).toMatchObject({qty:3,total:1500000});
    expect(result.rows.find(row=>row.label.includes('2–2,5 PK'))).toMatchObject({qty:2,total:2300000});
    expect(result.total).toBe(4000000);
    expect(calculatePipeReplacementEstimate({units:1,selected:{freon:['smallTopup']}}).total).toBe(700000);
  });
  it('includes the requested category presets and readable term structure',()=>{
    expect(QUICK_ESTIMATE_TERMS).toHaveLength(8);
    expect(QUICK_ESTIMATE_TERMS.join(' ')).toContain('perapian tembok, plafon, plesteran');
    expect(QUICK_ESTIMATE_SPAREPART_TERMS).toContain('TIDAK ADA garansi sparepart');
    expect(QUICK_ESTIMATE_OTHER_SERVICE_TERMS).toContain('3 hari kalender');
    expect(estimateTermLines(QUICK_ESTIMATE_SPAREPART_TERMS)[0]).toBe('SYARAT & KETENTUAN PERGANTIAN SPAREPART & SERVICE ACLEAN');
    expect(estimateTermParts('- **Garansi instalasi (30 hari):** Berlaku.')).toMatchObject({kind:'bullet',spans:[{text:'Garansi instalasi (30 hari):',bold:true},{text:' Berlaku.',bold:false}]});
  });
  it('uses the selected installation or pipe work title while preserving approved terms',()=>{
    for (const [mode, workType, heading] of [
      ['install','new','Ketentuan & catatan pasang AC baru AClean'],
      ['install','move','Ketentuan & catatan bongkar pasang AClean'],
      ['install','mixed','Ketentuan & catatan bongkar & pasang terpisah AClean'],
      ['pipe','new','Ketentuan & catatan ganti instalasi pipa AClean'],
    ]) {
      const terms=quickEstimateTermsFor(mode,workType);
      expect(terms[0]).toBe(heading);
      expect(terms.slice(1)).toEqual(QUICK_ESTIMATE_TERMS.slice(1));
    }
  });
  it.each(['',-1,Infinity,NaN])('rejects incomplete/invalid manual price %s',unitPrice=>{
    const item={label:'Kapasitor',qty:1,unit:'pcs',unitPrice};
    expect(manualEstimateItemError(item)).toBeTruthy();
    expect(calculateManualEstimate([item]).rows).toEqual([]);
  });
  it('allows complimentary items and calculates decimal quantities',()=>{
    expect(calculateManualEstimate([{label:'Bonus',qty:1,unit:'pcs',unitPrice:0},{label:'Extra',qty:2.5,unit:'m',unitPrice:30000}]).total).toBe(75000);
  });
  it('has no base charge for sparepart and sums mixed installation groups',()=>{
    expect(calculateManualEstimate([])).toEqual({rows:[],total:0});
    const groups=[{pk:'1',qty:2},{pk:'2.5',qty:3}];
    expect(calculateInstallEstimate({groups,workType:'new'}).total).toBe(2150000);
  });
});
