<script lang="ts">
  import { getContext, onMount } from 'svelte';
  import { api } from '$lib/api';
  import { ChevronLeft, ChevronRight, Factory, FileSpreadsheet, Plus, Search, Trash2, Upload, UserRoundPlus, Users, X } from 'lucide-svelte';
  import WorkbenchListFilters from '../WorkbenchListFilters.svelte';
  import CustomerManager from '../CustomerManager.svelte';
  import QuoteWorkbook from '../QuoteWorkbook.svelte';
  import QuoteCustomerLinks from '../QuoteCustomerLinks.svelte';
  import { catalogSourceTitle as sourceLabel, type CatalogSource, type CustomerProfile } from '../catalog-types';
  const desk = getContext<any>('order-desk');

  let detailSource = $state<any>(null);
  let detailSearch = $state('');
  let reuploadInput = $state<HTMLInputElement | null>(null);
  let catalogSourceInput = $state<HTMLInputElement | null>(null);
  let catalogSourceFileButton = $state<HTMLButtonElement | null>(null);
  const catalogTabs = ['customers', 'quote', 'cost'] as const;
  let activeCatalogTab = $state<typeof catalogTabs[number]>('customers');
  let quoteSearch = $state('');
  let quoteWorkbook = $state<CatalogSource | null>(null);
  let linkTarget = $state<{ sourceId?: string; profile?: CustomerProfile } | null>(null);
  let customerProfiles = $state<CustomerProfile[]>([]);
  let customerProfilesLoading = $state(true);
  let customerProfilesError = $state('');

  function selectCatalogTab(tab: typeof catalogTabs[number]) {
    activeCatalogTab = tab;
    if (tab !== 'customers') desk.catalogKind = tab;
  }
  function onCatalogTabKeydown(event: KeyboardEvent, index: number) {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? catalogTabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + catalogTabs.length) % catalogTabs.length;
    selectCatalogTab(catalogTabs[next]);
    const buttons = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  }

  const costSources = $derived((desk.catalogSources as CatalogSource[]).filter((source) => source.kind === 'cost'));
  const quoteSources = $derived((desk.catalogSources as CatalogSource[])
    .filter((source) => source.kind === 'quote')
    .sort((left, right) => sourceLabel(left).localeCompare(sourceLabel(right), 'zh-CN')));
  const visibleQuotes = $derived(quoteSources.filter((source) => sourceLabel(source).toLowerCase().includes(quoteSearch.trim().toLowerCase())));

  async function loadCustomerProfiles() {
    customerProfilesLoading = true;
    customerProfilesError = '';
    try {
      const result = await api.get<{ data: CustomerProfile[] }>('/api/customer-profiles');
      customerProfiles = result.data;
    } catch (reason) {
      customerProfilesError = reason instanceof Error ? reason.message : '客户资料加载失败';
    } finally {
      customerProfilesLoading = false;
    }
  }
  const filterFields = $derived([
    { key: 'catalogSearch', label: '搜索', type: 'search' as const, value: desk.catalogSearch, placeholder: '名称 / 分类 / 公司 / 项目' },
    { key: 'catalogCategory', label: '分类', value: desk.catalogCategory, options: [{ value: '', label: '全部分类' }, ...desk.catalogCategories.map((value: string) => ({ value, label: value }))] },
    { key: 'catalogSourceId', label: '厂商', value: desk.catalogSourceId, options: [{ value: '', label: '全部厂商' }, ...costSources.map((item: CatalogSource) => ({ value: item.id, label: item.library_name && item.library_name !== item.owner_name ? `${item.owner_name} · ${item.library_name}` : item.owner_name }))] },
  ]);
  function clearFilters() { desk.catalogSearch = ''; desk.catalogCategory = ''; desk.catalogSourceId = ''; }
  const detailItems = () => {
    const keyword = detailSearch.trim().toLowerCase();
    const list = desk.catalogCost;
    return list.filter((item: any) => item.source_id === detailSource?.id && (!keyword || `${item.name} ${item.category} ${item.specification || ''} ${item.supplier_name || item.remark || ''}`.toLowerCase().includes(keyword)));
  };
  const previewColumns = () => Object.keys(desk.catalogImportPreview?.rows?.[0] || {}).filter((key) => !['source_file', 'source_sheet'].includes(key)).slice(0, 6);
  function closeTopLayer() {
    if (desk.catalogImportPreview) desk.cancelCatalogImport();
    else if (desk.catalogSourceOpen) desk.catalogSourceOpen = false;
    else if (detailSource) detailSource = null;
    else if (quoteWorkbook) quoteWorkbook = null;
    else if (linkTarget) linkTarget = null;
  }

  onMount(loadCustomerProfiles);
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') closeTopLayer(); }} />
<input type="file" accept=".xlsx,.xls,.csv" class="visually-hidden" bind:this={reuploadInput} onchange={desk.onCatalogReuploadChange} />

<section class="page-section workbench-list-page catalog-page">
  <div class="section-heading">
    <div><p class="section-kicker">基础资料</p><h2>报价库与成本库</h2></div>
    {#if activeCatalogTab !== 'customers'}
      {#if desk.canManageCatalog}
        <button class="primary-action" type="button" onclick={() => desk.openCatalogSourceForm()}><Plus size={16} />{activeCatalogTab === 'quote' ? '新增报价' : '新增成本库'}</button>
      {:else}<span class="readonly-badge">只读</span>{/if}
    {/if}
  </div>

  <div class="catalog-tabs" role="tablist" aria-label="报价库、成本库与客户管理">
    <button role="tab" aria-selected={activeCatalogTab === 'customers'} tabindex={activeCatalogTab === 'customers' ? 0 : -1} class:active={activeCatalogTab === 'customers'} onclick={() => selectCatalogTab('customers')} onkeydown={(event) => onCatalogTabKeydown(event, 0)}><Users size={16} />客户管理</button>
    <button role="tab" aria-selected={activeCatalogTab === 'quote'} tabindex={activeCatalogTab === 'quote' ? 0 : -1} class:active={activeCatalogTab === 'quote'} onclick={() => selectCatalogTab('quote')} onkeydown={(event) => onCatalogTabKeydown(event, 1)}><FileSpreadsheet size={16} />报价库</button>
    <button role="tab" aria-selected={activeCatalogTab === 'cost'} tabindex={activeCatalogTab === 'cost' ? 0 : -1} class:active={activeCatalogTab === 'cost'} onclick={() => selectCatalogTab('cost')} onkeydown={(event) => onCatalogTabKeydown(event, 2)}><Factory size={16} />厂商成本库</button>
  </div>

  {#if desk.catalogLoading && !desk.catalogLoaded}
    <p class="catalog-loading" role="status">正在加载报价库与成本库…</p>
  {/if}

  {#if activeCatalogTab === 'customers'}
    <CustomerManager profiles={customerProfiles} {quoteSources} loading={customerProfilesLoading} loadError={customerProfilesError}
      reload={loadCustomerProfiles} onOpenQuote={(source) => quoteWorkbook = source} onAddQuote={(profile) => linkTarget = { profile }} />
  {:else if activeCatalogTab === 'quote'}
    <div class="catalog-filters catalog-quote-filter">
      <label class="search-field"><Search size={16} /><input bind:value={quoteSearch} aria-label="搜索报价标题" placeholder="搜索报价标题" /></label>
    </div>
    <div class="table-panel catalog-register"><div class="table-scroll">
      <table aria-label="报价库">
        <thead><tr><th scope="col">报价名称</th><th scope="col" class="catalog-register-actions-column quote-register-actions-column">操作</th></tr></thead>
        <tbody>
          {#each visibleQuotes as source (source.id)}
            <tr>
              <td><button class="link-action catalog-register-name" type="button" onclick={() => quoteWorkbook = source}><FileSpreadsheet size={16} /><span>{sourceLabel(source)}</span></button></td>
              <td><div class="catalog-register-actions">
                <button class="link-action catalog-quote-customers" type="button" onclick={() => linkTarget = { sourceId: source.id }}><UserRoundPlus size={16} />使用客户</button>
                {#if desk.canManageCatalog}<button class="delete-action" type="button" title="删除报价" aria-label={`删除报价 ${sourceLabel(source)}`} disabled={desk.busy} onclick={() => desk.deleteCatalogSource(source)}><Trash2 size={15} /></button>{/if}
              </div></td>
            </tr>
          {:else}<tr><td colspan="2"><div class="empty-table">{quoteSearch ? '没有匹配的报价。' : '暂无报价表。'}</div></td></tr>{/each}
        </tbody>
      </table>
    </div></div>
  {:else}
    <WorkbenchListFilters fields={filterFields} onchange={(key, value) => desk[key] = value} onclear={clearFilters} label="成本库筛选" />
    <div class="workbench-statistics"><div class="workbench-statistics-head"><span>当前筛选结果 · {desk.visibleCatalog.length} 条资料</span></div><div class="summary-row"><div><span>资料条目</span><b>{desk.visibleCatalog.length}</b></div><div><span>厂商来源</span><b>{new Set(desk.visibleCatalog.map((item: any) => item.source_id || item.customer_name || '通用')).size}</b></div><div><span>涉及分类</span><b>{new Set(desk.visibleCatalog.map((item: any) => item.category || '未分类')).size}</b></div></div></div>
    <div class="table-tools workbench-table-tools"><div class="order-table-heading"><h3>厂商成本明细</h3><span class="filter-result">共 {desk.visibleCatalog.length} 条，第 {desk.catalogPage} / {desk.catalogPageCount} 页</span></div></div>
    <details class="catalog-sources-disclosure"><summary>来源配置<span>{costSources.length} 个厂商</span><ChevronRight size={15} /></summary>
      <div class="catalog-source-grid">
        {#each costSources as source}
          <div class:active={desk.catalogSourceId === source.id} class="catalog-source-card">
            <button class="catalog-source-select" onclick={() => desk.catalogSourceId = desk.catalogSourceId === source.id ? '' : source.id}><span>厂商</span><b>{source.owner_name}</b><small>{source.item_count} 个项目 · {sourceLabel(source)}</small></button>
            <div class="catalog-source-actions">
              <button class="catalog-source-detail" onclick={() => { detailSearch = ''; detailSource = source; }}>查看明细</button>
              {#if desk.canManageCatalog}<button class="catalog-source-detail" onclick={() => { if (desk.beginCatalogReupload(source.id)) reuploadInput?.click(); }}>重新上传配置</button><button class="catalog-source-detail danger-link" title="删除该成本库及其条目" disabled={desk.busy} onclick={() => desk.deleteCatalogSource(source)}>删除成本库</button>{/if}
            </div>
          </div>
        {:else}<div class="catalog-empty-source"><FileSpreadsheet size={20} /><span>暂无厂商成本来源</span></div>{/each}
      </div>
    </details>
    <div class="table-panel catalog-table-panel"><div class="table-scroll"><table>
      <thead><tr><th>分类</th><th>项目名称</th><th>厂商</th><th>制作要求 / 备注</th><th>单位</th><th>成本单价</th>{#if desk.canManageCatalog}<th class="catalog-item-action">操作</th>{/if}</tr></thead>
      <tbody>{#each desk.pagedCatalog as item}<tr><td><span class="category-label" title={item.category || '未分类'}>{item.category || '未分类'}</span></td><td title={item.name}><b>{item.name}</b></td><td title={item.source_owner || item.customer_name || '通用'}>{item.source_owner || item.customer_name || '通用'}</td><td title={item.specification || item.remark || '—'}>{item.specification || item.remark || '—'}</td><td title={item.unit}>{item.unit}</td><td class="money" title={desk.money(item.cost_unit)}>{desk.money(item.cost_unit)}</td>{#if desk.canManageCatalog}<td class="catalog-item-action"><button class="delete-action" type="button" title="删除该条成本资料" aria-label={`删除成本资料 ${item.name}`} disabled={desk.busy} onclick={() => desk.deleteCatalogItem('cost', item)}><Trash2 size={14} /></button></td>{/if}</tr>{:else}<tr><td colspan={desk.canManageCatalog ? 7 : 6}><div class="empty-table">当前资料库没有符合条件的条目。{#if filterFields.some((field) => field.value)}<button class="outline-action" type="button" onclick={clearFilters}>清空筛选</button>{/if}</div></td></tr>{/each}</tbody>
    </table></div></div>
    {#if desk.catalogPageCount > 1}
      <nav class="order-pagination catalog-pagination" aria-label="资料库分页">
        <button class="icon-control" title="上一页" aria-label="上一页" disabled={desk.catalogPage === 1} onclick={() => desk.setCatalogPage(desk.catalogPage - 1)}><ChevronLeft size={17} /></button>
        <span class="catalog-page-status">第 {desk.catalogPage} / {desk.catalogPageCount} 页</span>
        <button class="icon-control" title="下一页" aria-label="下一页" disabled={desk.catalogPage === desk.catalogPageCount} onclick={() => desk.setCatalogPage(desk.catalogPage + 1)}><ChevronRight size={17} /></button>
      </nav>
    {/if}
  {/if}
</section>

{#if desk.catalogSourceOpen}
  <div class="project-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) desk.catalogSourceOpen = false; }}>
    <div class="project-modal" role="dialog" aria-modal="true" aria-labelledby="catalog-source-title">
      <div class="project-modal-head"><div><p class="section-kicker">新增资料库</p><h2 id="catalog-source-title">新增{desk.catalogKind === 'quote' ? '报价' : '厂商成本库'}</h2><span>{desk.catalogKind === 'quote' ? '填写报价名称并上传工作表。' : '同一厂商可维护多个成本库；填写厂商与成本库名称并上传配置文件。'}</span></div><button class="icon-control" aria-label="关闭新增资料库" onclick={() => desk.catalogSourceOpen = false}><X size={18} /></button></div>
      <form onsubmit={(event) => { event.preventDefault(); desk.submitCatalogSourceForm(); }}>
        <div class="project-modal-body">
          {#if desk.catalogKind === 'cost'}
            <label>厂商名称 <em>*</em><input bind:value={desk.catalogSourceName} maxlength="80" placeholder="例如：硕达" required /></label>
          {/if}
          <label>{desk.catalogKind === 'quote' ? '报价名称' : '成本库名称'} <em>*</em><input bind:value={desk.catalogSourceLibraryName} maxlength="80" placeholder={desk.catalogKind === 'quote' ? '例如：2025 年常规报价' : '例如：2025 年材料成本'} required /></label>
          <div class="catalog-file-field" role="group" aria-labelledby="catalog-file-label">
            <span id="catalog-file-label">导入文件 <em>*</em></span>
            <input type="file" accept=".xlsx,.xls,.csv" hidden disabled={desk.busy} bind:this={catalogSourceInput}
              onchange={(event) => {
                desk.setCatalogSourceFile(event.currentTarget.files?.[0] ?? null);
                event.currentTarget.value = '';
              }} />
            <div class="catalog-file-control" class:has-file={desk.catalogSourceFile}>
              {#if desk.catalogSourceFile}
                <div class="catalog-file-summary" role="status">
                  <FileSpreadsheet size={17} aria-hidden="true" />
                  <div>
                    <b title={desk.catalogSourceFile.name}>{desk.catalogSourceFile.name}</b>
                    <small>{desk.formatFileSize(desk.catalogSourceFile.size)}</small>
                  </div>
                </div>
              {/if}
              <div class="catalog-file-actions">
                <button class="outline-action" type="button" bind:this={catalogSourceFileButton}
                  disabled={desk.busy} aria-describedby={desk.catalogSourceFileError ? 'catalog-file-hint catalog-file-error' : 'catalog-file-hint'}
                  onclick={() => catalogSourceInput?.click()}>
                  {#if !desk.catalogSourceFile}<Upload size={15} />{/if}
                  {desk.catalogSourceFile ? '更换文件' : '选择文件'}
                </button>
                {#if desk.catalogSourceFile}
                  <button class="icon-control" type="button" title="移除文件" aria-label="移除文件" disabled={desk.busy}
                    onclick={() => { desk.setCatalogSourceFile(null); catalogSourceFileButton?.focus(); }}>
                    <X size={16} />
                  </button>
                {/if}
              </div>
            </div>
            <small id="catalog-file-hint" class="field-hint">支持 XLSX、XLS、CSV，最大 10 MB。</small>
            {#if desk.catalogSourceFileError}
              <small id="catalog-file-error" class="field-hint is-error" role="alert">{desk.catalogSourceFileError}</small>
            {/if}
          </div>
        </div>
        <div class="project-modal-footer"><button type="button" class="outline-action" onclick={() => desk.catalogSourceOpen = false}>取消</button><button type="submit" class="primary-action" disabled={desk.busy || (desk.catalogKind === 'cost' && !desk.catalogSourceName?.trim()) || !desk.catalogSourceLibraryName?.trim() || !desk.catalogSourceFile}>{desk.busy ? '正在解析文件…' : '预览导入内容'}</button></div>
      </form>
    </div>
  </div>
{/if}

{#if detailSource}
  <div class="drawer-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) detailSource = null; }}>
    <div class="export-drawer catalog-detail-viewer" role="dialog" aria-modal="true" aria-labelledby="catalog-detail-title">
      <div class="drawer-head"><div><p class="section-kicker">资料库明细</p><h2 id="catalog-detail-title">{detailSource.owner_name} · {sourceLabel(detailSource)}</h2><span>{detailSource.source_file || '手工配置'} · {detailSource.item_count} 个项目</span></div><button class="icon-control" aria-label="关闭明细" onclick={() => detailSource = null}><X size={17} /></button></div>
      <div class="drawer-body"><label class="search-field"><Search size={16} /><input bind:value={detailSearch} placeholder="搜索名称、分类或制作要求" /></label><div class="table-panel"><div class="table-scroll"><table><thead><tr><th>分类</th><th>名称</th><th>规格 / 要求</th><th>单位</th><th>单价</th>{#if desk.canManageCatalog}<th class="catalog-item-action">操作</th>{/if}</tr></thead><tbody>{#each detailItems() as item}<tr><td>{item.category || '未分类'}</td><td><b>{item.name}</b></td><td>{item.specification || item.remark || '—'}</td><td>{item.unit}</td><td class="money">{desk.money(detailSource.kind === 'quote' ? item.price_incl_tax : item.cost_unit)}</td>{#if desk.canManageCatalog}<td class="catalog-item-action"><button class="delete-action" type="button" title="删除该条资料" aria-label={`删除资料 ${item.name}`} disabled={desk.busy} onclick={() => desk.deleteCatalogItem(detailSource.kind, item)}><Trash2 size={14} /></button></td>{/if}</tr>{:else}<tr><td colspan={desk.canManageCatalog ? 6 : 5}><div class="empty-table">没有匹配的资料条目。</div></td></tr>{/each}</tbody></table></div></div></div>
      <div class="drawer-footer"><button class="outline-action" onclick={() => detailSource = null}>关闭</button></div>
    </div>
  </div>
{/if}

{#if desk.catalogImportPreview}
  <div class="drawer-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) desk.cancelCatalogImport(); }}>
    <div class="export-drawer catalog-detail-viewer" role="dialog" aria-modal="true" aria-labelledby="catalog-import-title">
      <div class="drawer-head"><div><p class="section-kicker">导入预览</p><h2 id="catalog-import-title">导入预览</h2><span class="catalog-import-file-name">{desk.catalogImportPreview?.file_name} · {desk.catalogImportPreview?.sheet || '首个工作表'}</span></div><button class="icon-control" aria-label="关闭导入预览" onclick={desk.cancelCatalogImport}><X size={17} /></button></div>
      <div class="drawer-body">
        <div class="import-preview-summary"><div><small>读取行数</small><b>{desk.catalogImportPreview?.total_rows}</b></div><div><small>有效行</small><b>{desk.catalogImportPreview?.valid_rows}</b></div><div><small>忽略行</small><b>{desk.catalogImportPreview?.ignored_rows}</b></div></div>
        {#if !desk.catalogImportTargetId}
          {#if desk.catalogKind === 'cost'}<label class="settings-name-field">厂商名称<input bind:value={desk.catalogImportOwner} maxlength="80" /></label>{/if}
          <label class="settings-name-field">{desk.catalogKind === 'quote' ? '报价名称' : '成本库名称'}<input bind:value={desk.catalogImportLibraryName} maxlength="80" /></label>
        {/if}
        {#if desk.catalogKind === 'quote' && !desk.catalogImportPreview?.valid_rows}<p class="field-hint">可保存并查看原工作表。订单联想需要识别到名称和报价单价。</p>{/if}
        <div class="import-column-map"><b>识别列</b><span>{previewColumns().join('、') || '未识别到表头'}</span></div>
        <div class="table-panel"><div class="table-scroll"><table><thead><tr>{#each previewColumns() as column}<th>{column}</th>{/each}</tr></thead><tbody>{#each desk.catalogImportPreview?.rows?.slice(0, 10) as row}<tr>{#each previewColumns() as column}<td>{String(row[column] ?? '')}</td>{/each}</tr>{:else}<tr><td colspan={Math.max(previewColumns().length, 1)}><div class="empty-table">没有可导入的有效行</div></td></tr>{/each}</tbody></table></div></div>
        {#if desk.catalogImportPreview?.errors?.length}<div class="import-errors"><b>忽略原因</b><ul>{#each desk.catalogImportPreview.errors.slice(0, 8) as issue}<li>{issue}</li>{/each}</ul></div>{/if}
      </div>
      <div class="drawer-footer"><button class="outline-action" onclick={desk.cancelCatalogImport}>取消</button><button class="primary-action" disabled={desk.busy || (desk.catalogKind === 'cost' && !desk.catalogImportPreview?.valid_rows) || (!desk.catalogImportTargetId && !desk.catalogImportLibraryName?.trim())} onclick={desk.confirmCatalogImport}>{desk.busy ? '导入中...' : desk.catalogImportTargetId ? '替换该资料库' : desk.catalogKind === 'quote' ? '保存报价表' : '导入成本库'}</button></div>
    </div>
  </div>
{/if}

{#if quoteWorkbook}
  {#key quoteWorkbook.id}<QuoteWorkbook source={quoteWorkbook} onclose={() => quoteWorkbook = null} />{/key}
{/if}
{#if linkTarget}
  <QuoteCustomerLinks sourceId={linkTarget.sourceId} profile={linkTarget.profile} profiles={customerProfiles} sources={quoteSources}
    loading={customerProfilesLoading} loadError={customerProfilesError} onclose={() => linkTarget = null} />
{/if}
