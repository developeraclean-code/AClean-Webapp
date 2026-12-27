import { describe, expect, it } from 'vitest';
import { groupVisibleMenus } from '../menuLayout.js';

describe('groupVisibleMenus', () => {
  it('only groups the caller-authorized objects without injecting menus', () => {
    const allowed = [{id:'orders',label:'Order Masuk'}, {id:'invoice',label:'Invoice'}, {id:'customers',label:'Customer'}];
    const result = groupVisibleMenus(allowed, 'Admin').flatMap(group=>group.items);
    expect(result).toHaveLength(allowed.length);
    expect(new Set(result)).toEqual(new Set(allowed));
    expect(result.some(item=>['settings','finance','pricelist'].includes(item.id))).toBe(false);
  });
  it('keeps staff menus and reference entries in the staff groups', () => {
    const allowed = ['dashboard','schedule','myreport','matcheckout','alatsaya','komisi','panduan','kodeerror','tatatertib'].map(id=>({id}));
    const result = groupVisibleMenus(allowed, 'Helper');
    expect(result.map(group=>group.label)).toEqual(['Tugas','Perlengkapan','Penghasilan','Referensi']);
    expect(new Set(result.flatMap(group=>group.items))).toEqual(new Set(allowed));
    expect(result.flatMap(group=>group.items).some(item=>item.id==='invoice')).toBe(false);
  });
  it('keeps future authorized menu entries in a fallback group', () => {
    const future={id:'new-authorized-menu',label:'Baru'};
    expect(groupVisibleMenus([future], 'Owner')).toEqual([{label:'Lainnya',items:[future]}]);
  });
  it('has no empty headings when no menu is authorized', () => {
    expect(groupVisibleMenus([], 'Finance')).toEqual([]);
  });
});
