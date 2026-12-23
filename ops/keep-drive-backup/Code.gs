/** AClean Keep backup: candidate only. No trigger is installed automatically. */
const KEEP_ROOT = '1xMZQXjmkCHdsUGUBbZxwqDfho1IcG59b';
const KEEP_DOCS = '1uMoWsEuW1-72DlS5oj5DhRet84S9NdwT';
const KEEP_ARCHIVE = '10gC1e9O2QRN8pU6Gz3bA-dx3ECoY06Rv';
const KEEP_TEST = '1PNVwj_gQSAOvRqy_FHn5guXraHPvhjhX';
const DAYS = ['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
function validateBackup_(data) {
  if (!data || data.format !== 'aclean.keep.snapshot.v1' || !Array.isArray(data.notes) || data.count !== data.notes.length || !Array.isArray(data.history) || data.historyCount !== data.history.length) throw new Error('Snapshot tidak valid');
  const seen = {};
  data.notes.forEach(row => {
    if (!row || !/^[0-9a-f-]{36}$/i.test(row.id) || seen[row.id] || !Number.isInteger(row.version) || row.version < 1 || !row.body || typeof row.body !== 'object' || Array.isArray(row.body)) throw new Error('Catatan tidak valid');
    seen[row.id] = true;
  });
}
function noteText_(row) {
  const n = row.body;
  const a = [String(n.title || 'Tanpa judul'), '', 'ID: '+row.id, 'Versi: '+row.version, 'Status: '+(n.section || 'active'), 'Disimpan: '+(row.updated_at || '-'), ''];
  if (n.content) a.push(String(n.content), '');
  DAYS.forEach(day => {
    a.push(day+(n.dates && n.dates[day] ? ' — '+n.dates[day] : ''), String(n.days && n.days[day] || ''));
    const teams = n.teams && Array.isArray(n.teams[day]) ? n.teams[day] : [];
    teams.forEach(t => a.push(String(t.name || 'Tim'), String(t.text || '')));
    a.push('');
  });
  return a.join('\n');
}
function archive_(data, archiveFolder) {
  const text = JSON.stringify(data);
  const name = 'keep-'+Utilities.formatDate(new Date(),'Asia/Jakarta','yyyyMMdd-HHmmss')+'-'+Utilities.getUuid()+'.json';
  const file = archiveFolder.createFile(name,text,MimeType.PLAIN_TEXT);
  if (file.getBlob().getDataAsString('UTF-8') !== text) throw new Error('Verifikasi arsip gagal');
  return file.getId();
}
function indexCards_(folder) {
  const result = {};
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    const match = (file.getDescription() || '').match(/^aclean\.keep\.note:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)
      || file.getName().match(/^KEEP-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
    if (!match) continue;
    const id = match[1].toLowerCase();
    if (result[id] || file.getMimeType() !== MimeType.GOOGLE_DOCS) throw new Error('Duplikat atau jenis dokumen kartu tidak sesuai');
    result[id] = file;
  }
  return result;
}
function writeCard_(row, folder, index) {
  const id = row.id.toLowerCase();
  const title = String(row.body.title || '').trim().replace(/[\r\n\u0000-\u001f]/g, ' ').slice(0, 180) || 'Tanpa judul';
  const name = title;
  const existing = index[id];
  if (row.body.section === 'deleted') {
    if (existing) {
      existing.setTrashed(true);
      if (!existing.isTrashed()) throw new Error('Dokumen belum masuk Sampah Drive');
    }
    return;
  }
  let doc;
  if (existing) {
    doc = DocumentApp.openById(existing.getId());
  } else {
    doc = DocumentApp.create('KEEP-' + id);
    DriveApp.getFileById(doc.getId()).moveTo(folder);
  }
  const text = noteText_(row);
  doc.getBody().setText(text);
  doc.saveAndClose();
  if (DocumentApp.openById(doc.getId()).getBody().getText() !== text) throw new Error('Verifikasi dokumen kartu gagal');
  const file = existing || DriveApp.getFileById(doc.getId());
  file.setDescription('aclean.keep.note:' + id);
  if (file.getDescription() !== 'aclean.keep.note:' + id) throw new Error('Verifikasi identitas dokumen gagal');
  file.setName(name);
  if (file.getName() !== name) throw new Error('Verifikasi nama dokumen gagal');
}
function fetchSnapshot_() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('KEEP_BACKUP_URL');
  const token = props.getProperty('KEEP_BACKUP_TOKEN');
  if (!url || !/^https:\/\//.test(url) || !token || token.length < 32) throw new Error('Konfigurasi sumber backup belum lengkap');
  const response = UrlFetchApp.fetch(url,{method:'get',headers:{Authorization:'Bearer '+token},muteHttpExceptions:true,followRedirects:false});
  if (response.getResponseCode() !== 200) throw new Error('Sumber Keep tidak tersedia atau menolak akses: '+response.getResponseCode());
  const data = JSON.parse(response.getContentText('UTF-8'));
  validateBackup_(data);
  return data;
}
function executeBackup_(data, docsFolder, archiveFolder) {
  validateBackup_(data);
  const archiveId = archive_(data, archiveFolder); // Preserve full metadata before editing documents.
  const index = indexCards_(docsFolder);
  data.notes.forEach(row => writeCard_(row, docsFolder, index));
  return {archiveId:archiveId,count:data.notes.filter(row => row.body.section !== 'deleted').length};
}
function writeStatus_(status, message, lastSuccess) {
  const folder = DriveApp.getFolderById(KEEP_ROOT);
  const name = 'STATUS BACKUP KEEP';
  const files = folder.getFilesByName(name);
  let doc;
  if (files.hasNext()) {
    const file = files.next();
    if (files.hasNext() || file.getMimeType() !== MimeType.GOOGLE_DOCS) throw new Error('Dokumen status tidak valid');
    doc = DocumentApp.openById(file.getId());
  } else {
    doc = DocumentApp.create(name);
    DriveApp.getFileById(doc.getId()).moveTo(folder);
  }
  const checked = Utilities.formatDate(new Date(),'Asia/Jakarta','dd MMM yyyy HH:mm:ss')+' WIB';
  const last = lastSuccess ? Utilities.formatDate(new Date(lastSuccess),'Asia/Jakarta','dd MMM yyyy HH:mm:ss')+' WIB' : 'belum ada';
  doc.getBody().setText(['STATUS BACKUP KEEP', 'Status: '+status, 'Pemeriksaan: '+checked,
    'Terakhir berhasil: '+last, message].join('\n'));
  doc.saveAndClose();
}
function backupKeepManual() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) throw new Error('Backup lain masih berjalan');
  const props = PropertiesService.getScriptProperties();
  try {
    const result = executeBackup_(fetchSnapshot_(), DriveApp.getFolderById(KEEP_DOCS), DriveApp.getFolderById(KEEP_ARCHIVE));
    const now = new Date().toISOString();
    writeStatus_('BERHASIL', 'Jumlah kartu: '+result.count, now);
    props.setProperty('KEEP_LAST_SUCCESS', now);
    console.log('Backup lengkap terverifikasi; jumlah kartu: '+result.count);
  } catch (error) {
    try { writeStatus_('GAGAL', 'Periksa riwayat eksekusi Apps Script.', props.getProperty('KEEP_LAST_SUCCESS')); } catch (ignored) { console.error('Status backup tidak dapat diperbarui.'); }
    throw error;
  } finally { lock.releaseLock(); }
}
function backupKeepTerjadwal() {
  const hour = Number(Utilities.formatDate(new Date(),'Asia/Jakarta','H'));
  // Apps Script can run at any minute in the hour. Off outside these hours.
  if (hour < 6 || hour >= 20) return;
  backupKeepManual();
}
// The final daily backup is approximate because Google can shift the trigger by 15 minutes.
function backupKeepJam20() {
  const local = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'H:mm').split(':').map(Number);
  const minutes = local[0]*60 + local[1];
  if (minutes < 19*60+45 || minutes > 20*60+15) return;
  backupKeepManual();
}
function aktifkanJadwalBackup() {
  const props = PropertiesService.getScriptProperties();
  const last = Date.parse(props.getProperty('KEEP_LAST_SUCCESS') || '');
  if (!Number.isFinite(last) || Date.now() - last > 24*60*60*1000 || last > Date.now()) throw new Error('Lakukan backup manual yang berhasil terlebih dahulu');
  if (!props.getProperty('KEEP_BACKUP_URL') || !props.getProperty('KEEP_BACKUP_TOKEN')) throw new Error('Konfigurasi backup belum lengkap');
  const handlers = ScriptApp.getProjectTriggers().map(trigger => trigger.getHandlerFunction());
  if (!handlers.includes('backupKeepTerjadwal')) ScriptApp.newTrigger('backupKeepTerjadwal').timeBased().everyHours(1).create();
  if (!handlers.includes('backupKeepJam20')) ScriptApp.newTrigger('backupKeepJam20').timeBased().inTimezone('Asia/Jakarta').atHour(20).nearMinute(0).everyDays(1).create();
  console.log('Pemicu dibuat; waktu pelaksanaan dapat bergeser.');
}
function ujiDataFiktif() {
  const id = '11111111-1111-4111-8111-111111111111';
  const data = {format:'aclean.keep.snapshot.v1',createdAt:new Date().toISOString(),count:1,historyCount:0,history:[],notes:[{id:id,version:1,updated_at:new Date().toISOString(),body:{title:'UJI FIKTIF',dates:{Senin:'Contoh'},days:{Senin:'Jadwal fiktif'},teams:{Senin:[{name:'Tim contoh',text:'Data contoh'}]},section:'active',futureField:{test:true}}}]};
  const test = DriveApp.getFolderById(KEEP_TEST);
  const result = executeBackup_(data,test,test);
  console.log('Uji arsip dan dokumen fiktif selesai; jumlah: '+result.count);
}
