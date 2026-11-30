export type CatalogSource = {
  id: string;
  kind: 'quote' | 'cost';
  owner_name: string;
  library_name?: string;
  source_file?: string;
  item_count?: number;
  customer_ids: string[];
  active?: number;
};

export type CustomerProfile = {
  id: string;
  name: string;
  tax_no: string;
  contact: string;
  phone: string;
  address: string;
  bank_name: string;
  bank_account: string;
  note: string;
};

export function catalogSourceTitle(source: CatalogSource) {
  return source.library_name?.trim() || source.source_file?.replace(/\.(xlsx?|csv)$/i, '') || (source.kind === 'cost' ? '未命名成本库' : '未命名报价库');
}
