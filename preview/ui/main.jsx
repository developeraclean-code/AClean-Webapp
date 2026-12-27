import React,{Suspense,lazy} from 'react';
import {createRoot} from 'react-dom/client';
import {profile} from './fixtures.js';
import {installPreviewNetwork} from './network.js';
import {groupVisibleMenus} from '../../src/lib/menuLayout.js';
export const menus=[
 ['dashboard','Dashboard'],['finance','Finance'],['wa-inbox','Planning Order'],['schedule-notes','Papan Catatan'],['orders','Order Masuk'],['schedule','Jadwal'],['invoice','Invoice'],['customers','Customer'],['inventory','Inventori'],['pricelist','Price List'],['wa-catalog','Katalog WA'],['teknisi','Tim Teknisi'],['laporantim','Laporan Tim'],['maintenance','Maintenance'],['project','Project'],['ara','ARA Chat'],['reports','Statistik'],['deletedaudit','Deleted Audit'],['monitoring','Monitoring'],['wa_groups','Monitor WA'],['settings','Pengaturan'],['mattrack','Stok Material'],['biaya','Biaya'],['myreport','Laporan Saya'],['matcheckout','Material Harian'],['alatsaya','Alat Saya'],['komisi','Komisi Saya'],['panduan','Panduan'],['kodeerror','Kode Error'],['tatatertib','Tata Tertib'],
].map(([id,label])=>({id,label}));
const field=new Set(['myreport','matcheckout','alatsaya','panduan']);
const href=id=>`?menu=${id}${field.has(id)?'&role=Teknisi':''}`;
const params=new URLSearchParams(location.search);const menu=params.get('menu');
if(menu){localStorage.setItem('aclean_lastMenu',menu);localStorage.setItem('aclean_localSession',JSON.stringify({...profile,_exp:Date.now()+3600000}));installPreviewNetwork();}
const App=lazy(()=>import('../../src/App.jsx'));
function Gallery(){return <main className="preview-gallery"><div style={{color:'#38bdf8',fontSize:11,letterSpacing:2,fontWeight:800}}>ACLEAN · PERAPIAN TAMPILAN LOKAL</div><h1>Preview menu satu per satu</h1><p>30 menu memakai komponen aplikasi dengan data contoh. Pilih halaman untuk melihat perubahan, mencoba filter, dan membuka tab. Aksi simpan tidak terhubung ke backend.</p>{[...groupVisibleMenus(menus.filter(item=>!field.has(item.id)),'Owner'),{label:'Staf lapangan',items:menus.filter(item=>field.has(item.id))}].map(group=><section key={group.label}><h2>{group.label}</h2><div className="preview-grid">{group.items.map(item=><a key={item.id} href={href(item.id)}><b>PREVIEW LOKAL</b><strong>{item.label}</strong><small>{field.has(item.id)?'Tampilan staf lapangan':'Tampilan Owner'} · Buka halaman →</small></a>)}</div></section>)}</main>}
function Preview(){return <><div className="preview-top"><a href="./">← Semua preview</a><span>Data contoh · {profile.role} · Simpan dinonaktifkan</span><select aria-label="Pilih preview menu" value={menu} onChange={event=>location.assign(href(event.target.value))}>{menus.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></div><div className="preview-mounted"><Suspense fallback={<div style={{padding:40}}>Memuat preview…</div>}><App/></Suspense></div></>}
createRoot(document.getElementById('root')).render(menu?<Preview/>:<Gallery/>);
