import * as XLSX from 'xlsx';
import { json } from '@sveltejs/kit';
import { importCatalogWorkbook, maxAttachmentSize } from '$lib/server/order-db';
import { catalogManageRoles, hasAnyRole } from '$lib/server/identity';
import type { RequestHandler } from './$types';

function readRows(fileName: string, data: Buffer): { rows: Array<Record<string, unknown>>; errors: string[]; readable: boolean; firstSheet?: string } {
  const errors: string[] = [];
  let workbook: XLSX.WorkBook;
  try { workbook = XLSX.read(data, { type: 'buffer', cellDates: false }); }
  catch { return { rows: [], errors: ['文件无法解析，请上传有效的 CSV、XLS 或 XLSX 文件'], readable: false }; }
  const valid: Array<Record<string, unknown>> = [];
  const nameHeaders = new Set(['name', '名称', '服务名称', '产品名称', '材料名称', '服务项目']);
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    const headerIndex = matrix.findIndex((cells) => cells.some((cell) => nameHeaders.has(String(cell || '').trim())));
    if (headerIndex < 0) {
      errors.push(`${sheetName}：未识别到名称列，已忽略整个工作表`);
      continue;
    }
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { range: headerIndex, defval: '' });
    const headerCells = matrix[headerIndex] || [];
    // 类别在真实表里常用合并单元格，只有首行有值；向下填充到后续行，保证每条都带类别。
    const categoryKey = headerCells.map((cell) => String(cell || '').trim()).find((cell) => ['category', '分类', '类别'].includes(cell));
    let previousName = '';
    let previousCategory = '';
    rows.forEach((sourceRow, index) => {
      const row: Record<string, unknown> = { ...sourceRow, source_file: fileName, source_sheet: sheetName };
      if (categoryKey) {
        const currentCategory = String(row[categoryKey] || '').trim();
        if (currentCategory) previousCategory = currentCategory;
        else if (previousCategory) row[categoryKey] = previousCategory;
      }
      let name = row.name || row['名称'] || row['服务名称'] || row['产品名称'] || row['材料名称'] || row['服务项目'];
      const sequence = row['序号'];
      if (!String(name || '').trim() && previousName && sequence !== '' && Number.isFinite(Number(sequence))) {
        const nameKey = ['name', '名称', '服务名称', '产品名称', '材料名称', '服务项目'].find((key) => key in row) || 'name';
        row[nameKey] = previousName;
        name = previousName;
      }
      if (String(name || '').trim()) {
        previousName = String(name).trim();
        valid.push(row);
      } else if (Object.values(sourceRow).some((value) => String(value || '').trim())) {
        errors.push(`${sheetName} 第 ${headerIndex + index + 2} 行缺少名称，已忽略`);
      }
    });
  }
  if (!workbook.SheetNames.length) errors.push('文件没有可读取的工作表');
  return { rows: valid, errors, readable: Boolean(workbook.SheetNames.length), firstSheet: workbook.SheetNames[0] };
}

export const POST: RequestHandler = async (event) => {
  const type = event.request.headers.get('content-type') || '';
  if (!type.includes('multipart/form-data')) return json({ error: { code: 'INVALID_CONTENT_TYPE', message: '请使用 multipart/form-data 上传资料库文件' } }, { status: 400 });
  const identity = await event.locals.getCurrentIdentity();
  // 预览会解析上传内容，同样属于资料库管理能力，必须在读取文件前统一鉴权。
  if (!identity || !hasAnyRole(identity, catalogManageRoles)) return json({ error: { code: 'FORBIDDEN', message: '没有导入资料库权限' } }, { status: 403 });
  const form = await event.request.formData();
  const file = form.get('file');
  const sourceId = String(form.get('source_id') || '');
  const mode = String(form.get('mode') || 'preview');
  const replace = String(form.get('replace') || '') === 'true';
  if (!(file instanceof File) || !file.size) return json({ error: { code: 'FILE_REQUIRED', message: '请选择资料库文件' } }, { status: 400 });
  if (file.size > maxAttachmentSize) return json({ error: { code: 'FILE_TOO_LARGE', message: '资料库文件不能超过 10MB' } }, { status: 413 });
  const data = Buffer.from(await file.arrayBuffer());
  const parsed = readRows(file.name, data);
  if (!parsed.readable) return json({ error: { code: 'INVALID_WORKBOOK', message: parsed.errors[0] } }, { status: 400 });
  if (mode !== 'import') return json({ data: { file_name: file.name, sheet: parsed.rows[0]?.source_sheet || parsed.firstSheet, total_rows: parsed.rows.length + parsed.errors.length, valid_rows: parsed.rows.length, ignored_rows: parsed.errors.length, errors: parsed.errors.slice(0, 100), rows: parsed.rows.slice(0, 20) } });
  try {
    const result = importCatalogWorkbook(parsed.rows, sourceId, {
      kind: String(form.get('kind') || ''),
      owner_name: String(form.get('owner_name') || ''),
      library_name: String(form.get('library_name') || '')
    }, { name: file.name, data }, replace, { name: identity.displayName, uid: identity.uid });
    return json({ data: { ...result, ignored: parsed.errors.length, errors: parsed.errors.slice(0, 100) } }, { status: 201 });
  } catch (reason) {
    return json({ error: { code: 'CATALOG_IMPORT_FAILED', message: reason instanceof Error ? reason.message : '资料库导入失败' } }, { status: 400 });
  }
};
