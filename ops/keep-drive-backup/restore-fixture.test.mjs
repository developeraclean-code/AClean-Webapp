import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {createSnapshot,validateSnapshot} from './snapshot.mjs';

test('pulihkan arsip fiktif ke database terisolasi tanpa kehilangan struktur',async()=>{
  const db=new PGlite();
  try {
    await db.exec('CREATE TABLE keep_notes (id text PRIMARY KEY, body jsonb NOT NULL, version integer NOT NULL, updated_at timestamptz, updated_by text)');
    const original={id:'contoh',body:{title:'Uji fiktif',dates:{Senin:'23 Desember'},days:{Senin:'Jadwal contoh'},teams:{Senin:[{name:'Tim',text:'Uji',jobStatuses:{a:'done'}}]},futureField:{nested:[1,2]}},version:3,updated_at:'2026-12-23T02:00:00Z',updated_by:'Penguji'};
    const archive=JSON.parse(JSON.stringify(createSnapshot([original])));validateSnapshot(archive);
    for(const row of archive.notes) await db.query('INSERT INTO keep_notes VALUES ($1,$2::jsonb,$3,$4::timestamptz,$5)',[row.id,JSON.stringify(row.body),row.version,row.updated_at,row.updated_by]);
    const result=await db.query('SELECT id, body, version, updated_by FROM keep_notes');
    assert.deepEqual(result.rows[0],{id:original.id,body:original.body,version:3,updated_by:'Penguji'});
  } finally {await db.close()}
});
