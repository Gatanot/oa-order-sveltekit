<script lang="ts">
  import { onMount } from 'svelte';
  import { ChevronLeft, ChevronRight, X } from 'lucide-svelte';
  import { api } from '$lib/api';
  import { catalogSourceTitle, type CatalogSource } from './catalog-types';

  type WorkbookPage = {
    original: boolean;
    sheets: string[];
    sheet: number;
    headers: string[];
    rows: string[][];
    page: number;
    page_count: number;
    row_start: number;
  };
  let { source, onclose }: { source: CatalogSource; onclose: () => void } = $props();
  let workbook = $state<WorkbookPage>();
  let loading = $state(true);
  let error = $state('');
  let tableScroll = $state<HTMLDivElement>();

  async function load(sheet = 0, page = 1) {
    loading = true;
    error = '';
    try {
      const params = new URLSearchParams({ source_id: source.id, sheet: String(sheet), page: String(page) });
      const result = await api.get<{ data: WorkbookPage }>(`/api/catalog/workbook?${params}`);
      workbook = result.data;
      if (tableScroll) tableScroll.scrollTop = 0;
    } catch (reason) {
      error = reason instanceof Error ? reason.message : '报价表加载失败';
    } finally {
      loading = false;
    }
  }
  onMount(() => { void load(); });
</script>

<div class="drawer-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onclose(); }}>
  <div class="export-drawer catalog-detail-viewer quote-workbook" role="dialog" aria-modal="true" aria-labelledby="quote-workbook-title">
    <div class="drawer-head">
      <div><h2 id="quote-workbook-title">{catalogSourceTitle(source)}</h2>{#if workbook && !workbook.original}<span>历史报价 · 已导入条目</span>{/if}</div>
      <button class="icon-control" type="button" aria-label="关闭报价表" onclick={onclose}><X size={18} /></button>
    </div>
    <div class="drawer-body" aria-busy={loading}>
      {#if error}<p class="customer-message error" role="alert">{error}</p>{/if}
      {#if workbook}
        {#if workbook.sheets.length > 1}
          <div class="quote-workbook-sheets" aria-label="工作表">
            {#each workbook.sheets as name, index}
              <button class="outline-action" type="button" aria-pressed={index === workbook.sheet} disabled={loading} onclick={() => load(index)}>{name}</button>
            {/each}
          </div>
        {/if}
        {#if workbook.rows.length}
          <div class="table-panel"><div class="table-scroll quote-workbook-scroll" bind:this={tableScroll}>
            <table aria-label={workbook.sheets[workbook.sheet]}>
              <thead><tr><th scope="col" aria-label="行号">#</th>{#each workbook.headers as header}<th scope="col">{header}</th>{/each}</tr></thead>
              <tbody>
                {#each workbook.rows as row, index}
                  <tr><th scope="row">{workbook.row_start + index}</th>{#each row as cell}<td>{cell}</td>{/each}</tr>
                {/each}
              </tbody>
            </table>
          </div></div>
        {:else}<div class="empty-table">这个工作表没有内容。</div>{/if}
        {#if workbook.page_count > 1}
          <nav class="order-pagination catalog-pagination" aria-label="工作表分页">
            <button class="icon-control" type="button" aria-label="上一页" disabled={loading || workbook.page === 1} onclick={() => load(workbook!.sheet, workbook!.page - 1)}><ChevronLeft size={17} /></button>
            <span class="catalog-page-status">第 {workbook.page} / {workbook.page_count} 页</span>
            <button class="icon-control" type="button" aria-label="下一页" disabled={loading || workbook.page === workbook.page_count} onclick={() => load(workbook!.sheet, workbook!.page + 1)}><ChevronRight size={17} /></button>
          </nav>
        {/if}
      {:else if loading}<p class="catalog-loading" role="status">正在打开报价表…</p>{/if}
    </div>
  </div>
</div>
