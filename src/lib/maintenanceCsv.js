// Parse quoted RFC 4180 fields without silently shifting locations containing commas.
export function parseMaintenanceCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false; let closed = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else field += ch;
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (ch === ',' || ch === '\n' || ch === '\r') {
      row.push(field); field = ''; closed = false;
      if (ch !== ',') { rows.push(row); row = []; if (ch === '\r' && input[i + 1] === '\n') i++; }
    } else if (closed && !/\s/.test(ch)) throw new Error('Format CSV tidak valid setelah tanda kutip');
    else if (ch === '"') throw new Error('Tanda kutip CSV tidak valid');
    else if (!closed) field += ch;
  }
  if (quoted) throw new Error('Tanda kutip CSV belum ditutup');
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
