/**
 * Adapte le CSV du stats-service (RFC 4180 : UTF-8 sans BOM, virgules, décimales à point) à un
 * Excel en français (décision utilisateur, étape 9b) : BOM UTF-8 (accents de « Agent n° 12 »),
 * séparateur « ; », décimales à virgule. Le CONTENU ne change pas : mêmes lignes, mêmes champs,
 * toujours entre guillemets ; la protection contre les formules posée par le serveur (apostrophe
 * devant = + - @) est conservée telle quelle.
 */

/** Analyse un CSV RFC 4180 → tableau de lignes (tableaux de champs). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  while (i < source.length) {
    const c = source[i];
    if (quoted) {
      if (c === '"') {
        if (source[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      field += c; i += 1; continue;
    }
    if (c === '"') { quoted = true; i += 1; continue; }
    if (c === ',') { row.push(field); field = ''; i += 1; continue; }
    if (c === '\r' || c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
      i += c === '\r' && source[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    field += c; i += 1;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

const DECIMAL = /^\d+\.\d+$/;

function excelField(value) {
  const local = DECIMAL.test(value) ? value.replace('.', ',') : value;
  return `"${local.replace(/"/g, '""')}"`;
}

/** Texte CSV du serveur → texte pour Excel (BOM + « ; » + décimales à virgule, fins de ligne CRLF). */
export function toExcelCsv(text) {
  return `﻿${parseCsv(text).map((row) => row.map(excelField).join(';')).join('\r\n')}\r\n`;
}

/** Blob du serveur → Blob adapté à Excel. */
export async function excelCsvBlob(blob) {
  const text = await blob.text();
  return new Blob([toExcelCsv(text)], { type: 'text/csv;charset=utf-8' });
}
