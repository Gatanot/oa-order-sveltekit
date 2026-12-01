<script lang="ts">
  import { Check, FileText, Maximize2, MessageSquareText, Paperclip, Plus, Trash2, X } from "lucide-svelte";
  import { getContext, tick } from "svelte";
  import { orderAdvanceAmount, orderExtraCostAmount, orderLineAmount as lineAmount, type OrderAdvanceScope } from '$lib/order-lines';
  const desk = getContext<any>("order-desk");
  let focusedQuoteRow = $state<string | null>(null);
  let editedQuoteRow: string | null = null;
  let focusedSupplierRow = $state<string | null>(null);
  let supplierQuery = $state('');
  let specEditor = $state<{ lineId: string; productLabel: string; draft: string } | null>(null);
  // 项目目前只在录入页维护：这里提供与「新建项目」对称的删除入口，项目下有订单时由服务端拒绝。
  function deleteSelectedProject() {
    const project = desk.projects.find((item: any) => item.id === desk.projectId);
    if (project) desk.deleteProject(project);
  }
  function extraCostTotal(p: any) { return (p.extra_costs || []).reduce((sum: number, extra: any) => sum + orderExtraCostAmount(extra), 0); }
  function extraCostCount(p: any) { return (p.extra_costs || []).length; }
  function costInputValue(value: number | string | undefined) { return typeof value === 'number' ? Number(value.toFixed(4)) : value ?? 0; }
  function resizeSpecField(field: HTMLTextAreaElement, _value: string) {
    let frame = 0;
    let width = 0;
    function resize() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const editing = document.activeElement === field;
        const scrollTop = editing ? field.scrollTop : 0;
        field.style.height = 'auto';
        const borderHeight = field.offsetHeight - field.clientHeight;
        field.style.height = `${field.scrollHeight + borderHeight}px`;
        field.scrollTop = editing && field.selectionStart === field.value.length ? field.scrollHeight : scrollTop;
      });
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width === width) return;
      width = entry.contentRect.width;
      resize();
    });
    observer.observe(field.parentElement ?? field);
    resize();
    return {
      update: resize,
      destroy() {
        observer.disconnect();
        cancelAnimationFrame(frame);
      }
    };
  }
  function openSpecEditor(lineId: string, trigger: HTMLButtonElement) {
    const index = desk.products.findIndex((product: any) => product.line_id === lineId);
    if (index < 0) return;
    const product = desk.products[index];
    const name = String(product.name || '').trim();
    trigger.focus({ preventScroll: true });
    specEditor = { lineId, productLabel: name ? `第 ${index + 1} 项 · ${name}` : `第 ${index + 1} 项产品`, draft: product.specification || '' };
  }
  function closeSpecEditor() { specEditor = null; }
  function showSpecFromStart(field: HTMLTextAreaElement) {
    const frame = requestAnimationFrame(() => {
      field.setSelectionRange(0, 0);
      field.scrollTop = 0;
    });
    return { destroy: () => cancelAnimationFrame(frame) };
  }
  function applySpecEditor() {
    if (!specEditor) return;
    const { lineId, draft } = specEditor;
    const index = desk.products.findIndex((product: any) => product.line_id === lineId);
    if (index >= 0 && draft !== (desk.products[index].specification || '')) {
      desk.updateProduct(index, 'specification', draft);
    }
    closeSpecEditor();
  }
  // 行备注是选填项，默认收在按钮后，有内容或手动展开时才占一行，避免每行产品都白占一整行。
  let remarkOpen = $state<Record<string, boolean>>({});
  function remarkVisible(product: any) {
    const explicit = remarkOpen[product.line_id];
    return explicit === undefined ? Boolean(String(product.remark || "").trim()) : explicit;
  }
  function toggleRemark(product: any, index: number) {
    const next = !remarkVisible(product);
    remarkOpen[product.line_id] = next;
    if (next) requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`input[data-remark-index="${index}"]`)?.focus());
  }
  function focusStaysInField(event: FocusEvent & { currentTarget: HTMLDivElement }) {
    return event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget);
  }
  function leaveQuoteField(event: FocusEvent & { currentTarget: HTMLDivElement }, lineId: string, index: number) {
    if (focusStaysInField(event)) return;
    if (editedQuoteRow === lineId) {
      desk.matchProductCatalog(index);
      editedQuoteRow = null;
    }
    focusedQuoteRow = null;
  }
  function closeQuoteSuggestions() {
    focusedQuoteRow = null;
    editedQuoteRow = null;
  }
  function suggestionInputKeydown(event: KeyboardEvent & { currentTarget: HTMLInputElement }, close: () => void) {
    if (event.key === 'Escape') {
      close();
    } else if (event.key === 'ArrowDown') {
      const option = event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.suggestion-menu button');
      if (option) { event.preventDefault(); option.focus(); }
    }
  }
  function suggestionOptionKeydown(event: KeyboardEvent & { currentTarget: HTMLButtonElement }, close: () => void) {
    const option = event.currentTarget;
    const input = option.closest('.autocomplete-field')?.querySelector('input');
    if (event.key === 'Escape') {
      input?.focus();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? option.nextElementSibling : option.previousElementSibling || input;
      if (next instanceof HTMLElement) next.focus();
    }
  }
  function selectQuote(index: number, id: string) {
    closeQuoteSuggestions();
    desk.applyProductCatalog(index, id);
  }
  function openSupplierSuggestions(lineId: string) {
    if (focusedSupplierRow !== lineId) supplierQuery = '';
    focusedSupplierRow = lineId;
  }
  function closeSupplierSuggestions() { focusedSupplierRow = null; desk.closeVendorPicker(); }
  async function addProduct(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    const editor = event.currentTarget.closest('.detail-editor');
    const index = desk.products.length;
    desk.addProduct();
    await tick();
    const field = editor?.querySelector<HTMLInputElement>(`[data-product-name="${index}"]`);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function addExtraCost(index: number, count: number) {
    desk.addExtraCost(index);
    await tick();
    document.querySelector<HTMLInputElement>(`[data-extra-amount="${index}:${count}"]`)?.focus();
  }
</script>

<section class="entry-layout">
  <form class="order-form" onsubmit={desk.submitOrder} oninput={desk.markOrderDirty}>
    <div class="form-title"><div><p class="section-kicker">订单录入</p><h3>{desk.editingOrderId ? "编辑订单" : "新增订单"}</h3><span>订单保存后可在列表中查看、筛选和再次编辑</span></div><button type="button" class="outline-action" onclick={() => desk.navigate("/orders")}>取消</button></div>
    <div class="form-grid">
      <label>客户 <em>*</em><select bind:value={desk.customerId} onchange={desk.onCustomerChange} required><option value="">{desk.customers.length ? "请选择客户" : "暂无客户，请先在客户管理中新增客户"}</option>{#each desk.customers as c}<option value={c.id}>{c.name}</option>{/each}</select></label>
      <label>项目 <span class="optional-mark">选填</span><div class="field-with-action"><select bind:value={desk.projectId} disabled={!desk.customerId}><option value="">不关联项目（自动归入非分配项目）</option>{#each desk.filteredProjects as p}<option value={p.id}>{p.name} · {p.owner || "未分配"}</option>{/each}</select><button type="button" class="mini-create" disabled={!desk.customerId} title={desk.customerId ? "新增项目" : "请先选择客户"} onclick={() => (desk.showProjectForm = !desk.showProjectForm)}><Plus size={14}/>新建项目</button>{#if desk.canManageOrders}<button type="button" class="icon-control project-delete" title={desk.projectId ? "删除当前项目" : "请先选择要删除的项目"} aria-label="删除当前项目" disabled={!desk.projectId || desk.busy} onclick={deleteSelectedProject}><Trash2 size={15}/></button>{/if}</div></label>
      {#if desk.showProjectForm}
        <div class="full inline-create-form">
          <label>新项目名称 <em>*</em><input bind:value={desk.newProject} placeholder="例如：办公楼改造项目" /></label>
          <label>项目负责人<input bind:value={desk.newOwner} placeholder="例如：张三（可不填）" /></label>
          <div class="inline-create-actions"><button type="button" class="outline-action" onclick={() => (desk.showProjectForm = false)}>取消</button><button type="button" class="primary-action" disabled={desk.busy || !desk.newProject.trim()} onclick={desk.submitProject}>{desk.busy ? "保存中..." : "保存项目"}</button></div>
        </div>
      {/if}
      <label>执行公司<select bind:value={desk.executionCompany}><option value="">请选择执行公司</option>{#each desk.executionCompanyOptions as company}<option>{company}</option>{/each}</select></label>
      <label>订单来源<input bind:value={desk.orderSource} placeholder="例如：市场部-张三（可不填）" /></label>
      <label class="compact-field">订单日期 <em>*</em><input class="date-input" type="date" bind:value={desk.orderDate} onclick={(event) => (event.currentTarget as HTMLInputElement).showPicker?.()} required /></label>
      <label class="compact-field">交货日期<input class="date-input" type="date" bind:value={desk.deliveryDate} min={desk.orderDate} onclick={(event) => (event.currentTarget as HTMLInputElement).showPicker?.()} /></label>
      <label>指定设计师<select value={desk.designerUid ?? ""} onchange={(event) => { const uid = Number(event.currentTarget.value) || null; desk.designerUid = uid; desk.designer = desk.employees.find((employee: any) => employee.catsco_uid === uid)?.display_name || ""; }}><option value="">暂不指定</option>{#each desk.employees.filter((employee: any) => employee.role === 'designer') as employee}<option value={employee.catsco_uid}>{employee.display_name} · 编号 {employee.catsco_uid}{employee.department ? ` · ${employee.department}` : ''}</option>{/each}</select></label>
      <label>指定策划人<select value={desk.plannerUid ?? ""} onchange={(event) => { const uid = Number(event.currentTarget.value) || null; desk.plannerUid = uid; desk.planner = desk.employees.find((employee: any) => employee.catsco_uid === uid)?.display_name || ""; }}><option value="">暂不指定</option>{#each desk.employees.filter((employee: any) => employee.role === 'planner') as employee}<option value={employee.catsco_uid}>{employee.display_name} · 编号 {employee.catsco_uid}{employee.department ? ` · ${employee.department}` : ''}</option>{/each}</select></label>
      <label class="compact-field">订单状态<select bind:value={desk.status}><option>已提交</option><option>已完成</option></select></label>
      <label class="compact-field">录入人<input value={desk.createdBy} readonly title="录入人取自员工档案姓名，不可修改" /></label>
      <label class="compact-field">结款状态<select bind:value={desk.paymentStatus}><option>未结款</option><option>已结款</option></select></label>
    </div>

    <div class="detail-editor">
      <div class="detail-editor-toolbar">
        <div class="editor-heading"><h3>下单明细</h3><button type="button" class="outline-action" onclick={addProduct}><Plus size={15}/>添加产品</button></div>
        {#if desk.products.length}
          <div class="repeat-header editor-row" aria-hidden="true"><span class="row-index-head">序号</span><div class="repeat-header-fields"><span>产品名称</span><span class="head-spec">规格和技术要求</span><span>数量</span><span>单位</span><span>销售单价</span><span>销售小计</span><span>供应商</span><span>成本单价</span></div></div>
        {/if}
      </div>
      {#each desk.products as product, i (product.line_id || i)}
        {@const quoteOptions = focusedQuoteRow === product.line_id && !product.catalog_id ? desk.quoteOptions(product.name).slice(0, 6) : []}
        {@const supplierFocusActive = focusedSupplierRow === product.line_id}
        {@const supplierOpen = supplierFocusActive || desk.vendorPickerIndex === i}
        {@const supplierQueryValue = supplierFocusActive ? supplierQuery : ''}
        {@const supplierOptions = supplierOpen ? desk.supplierOptions(i, supplierQueryValue) : []}
        {@const exactCostMatches = supplierOpen ? desk.costMatches(i) : []}
        {@const extraCost = extraCostTotal(product)}
        {@const totalCost = lineAmount(product.quantity, product.cost_unit) + extraCost}
        {@const reimbursement = product.advance_reimbursement}
        {@const extrasOnly = product.advance && product.advance_scope === 'extras'}
        {@const advanceAmount = product.advance ? orderAdvanceAmount(product) : 0}
        {@const fixedReimbursement = reimbursement && !reimbursement.amount_tracks_cost}
        {@const displayAmount = fixedReimbursement ? reimbursement.amount : advanceAmount}
        {@const showAmount = displayAmount > 0 && displayAmount.toFixed(2) !== totalCost.toFixed(2)}
        {@const advanceHint = advanceAmount > 0 ? '' : extrasOnly ? '请选择有金额的额外成本' : '请填写成本'}
        {@const showAdvanceNote = product.advance && (reimbursement || showAmount || advanceHint)}
        {@const advanceNoteId = `advance-note-${product.line_id}`}
        <div class="product-row">
          <span class="row-index" aria-hidden="true">{i + 1}</span>
          <div class="repeat-row editor-row">
            <div class="product-name-cell">
              <span class="product-field-label" aria-hidden="true">产品名称</span>
              <div class="autocomplete-field" class:catalog-matched={Boolean(product.catalog_id)} onfocusout={(event) => leaveQuoteField(event, product.line_id, i)}>
                <input data-product-name={i} aria-label={`第 ${i + 1} 项产品名称`} value={product.name} title={product.name || '输入产品名称搜索报价库'} placeholder="输入或搜索产品"
                  onfocus={() => { focusedQuoteRow = product.line_id; desk.closeVendorPicker(); }} onkeydown={(event) => suggestionInputKeydown(event, closeQuoteSuggestions)}
                  oninput={(event) => { focusedQuoteRow = product.line_id; editedQuoteRow = product.line_id; desk.updateProduct(i, 'name', event.currentTarget.value); }} />
                {#if product.catalog_id}<span class="catalog-match-mark" title="已匹配报价库"><Check size={13} /></span>{/if}
                {#if quoteOptions.length}
                  <div class="suggestion-menu">
                    {#each quoteOptions as item (item.id)}
                      <button type="button" onmousedown={(event) => event.preventDefault()} onclick={() => selectQuote(i, item.id)} onkeydown={(event) => suggestionOptionKeydown(event, closeQuoteSuggestions)}>
                        <span>{item.name}</span><small>{item.unit} · ¥{(item.price_incl_tax / 100).toFixed(2)} · {item.category || '报价库'}{item.source_library || item.source_owner || item.customer_name ? ` · ${item.source_library || item.source_owner || item.customer_name}` : ''}</small>
                        {#if item.specification}<small class="suggestion-spec">{item.specification}</small>{/if}
                      </button>
                    {/each}
                  </div>
                {:else if focusedQuoteRow === product.line_id && product.name?.trim() && desk.catalogLoading}
                  <div class="suggestion-menu"><span class="cost-empty muted">报价库加载中…</span></div>
                {/if}
              </div>
            </div>
            <div class="product-spec-cell">
              <span class="product-field-label" aria-hidden="true">规格和技术要求</span>
              <div class="product-spec-input">
                <textarea class="product-spec-field" rows={1} aria-label={`第 ${i + 1} 项规格和技术要求`} value={product.specification || ''} use:resizeSpecField={product.specification || ''} oninput={(e) => desk.updateProduct(i, 'specification', e.currentTarget.value)} onblur={(e) => e.currentTarget.scrollTo(0, 0)} placeholder="规格和技术要求"></textarea>
                <button type="button" class="icon-control product-spec-expand" title="展开规格和技术要求" aria-label={`展开第 ${i + 1} 项规格和技术要求`} aria-haspopup="dialog" onclick={(event) => openSpecEditor(product.line_id, event.currentTarget)}><Maximize2 size={15} /></button>
              </div>
            </div>
            <div class="product-field"><span class="product-field-label" aria-hidden="true">数量</span><input type="number" inputmode="decimal" min="0.01" step="any" value={product.quantity} aria-label={`第 ${i + 1} 项产品数量`} oninput={(e) => desk.updateProduct(i, 'quantity', e.currentTarget.value)} /></div>
            <div class="product-field"><span class="product-field-label" aria-hidden="true">单位</span><input value={product.unit} aria-label={`第 ${i + 1} 项产品单位`} oninput={(e) => desk.updateProduct(i, 'unit', e.currentTarget.value)} /></div>
            <div class="product-field"><span class="product-field-label" aria-hidden="true">销售单价</span><input type="number" inputmode="decimal" min="0" step="0.01" value={product.unit_price} aria-label={`第 ${i + 1} 项销售单价（元）`} oninput={(e) => desk.updateProduct(i, 'unit_price', e.currentTarget.value)} /></div>
            <div class="product-field"><span class="product-field-label" aria-hidden="true">销售小计</span><input readonly aria-label={`第 ${i + 1} 项销售小计（元）`} value={lineAmount(product.quantity, product.unit_price).toFixed(2)} /></div>
            <div class="product-field">
              <span class="product-field-label" aria-hidden="true">供应商</span>
              <div class="autocomplete-field" class:catalog-matched={Boolean(product.cost_catalog_id)} onfocusout={(event) => {
                if (!focusStaysInField(event)) closeSupplierSuggestions();
              }}>
                <input value={product.vendor || ''} autocomplete="off" aria-label={`第 ${i + 1} 项供应商`} placeholder="搜索供应商" title={product.vendor || '输入供应商名称搜索成本库，也会按产品名称分词推荐'}
                  onfocus={() => openSupplierSuggestions(product.line_id)} onclick={() => openSupplierSuggestions(product.line_id)}
                  onkeydown={(event) => suggestionInputKeydown(event, closeSupplierSuggestions)}
                  oninput={(event) => { openSupplierSuggestions(product.line_id); supplierQuery = event.currentTarget.value; desk.updateProduct(i, 'vendor', supplierQuery); }} />
                {#if supplierOptions.length}
                  <div class="suggestion-menu supplier-suggestion-menu">
                    {#if exactCostMatches.length > 1}<span class="suggestion-hint">同名产品有 {exactCostMatches.length} 个供应商/成本，请选择</span>{/if}
                    {#each supplierOptions as option (option.cost ? `cost-${option.cost.id}` : `vendor-${option.vendor}`)}
                      <button type="button" onmousedown={(event) => event.preventDefault()} onkeydown={(event) => suggestionOptionKeydown(event, closeSupplierSuggestions)} onclick={(event) => {
                        desk.applySupplierOption(i, option);
                        event.currentTarget.closest('.autocomplete-field')?.querySelector('input')?.focus();
                        closeSupplierSuggestions();
                      }}>
                        <span>{option.vendor}</span>
                        {#if option.cost}
                          <small>{option.cost.name} · ¥{(option.cost.cost_unit / 100).toFixed(2)} / {option.cost.unit || '项'}</small>
                          {#if option.cost.specification}<small class="suggestion-spec">{option.cost.specification}</small>{/if}
                        {:else}<small>仅填供应商</small>{/if}
                      </button>
                    {/each}
                  </div>
                {:else if supplierOpen && (supplierQueryValue.trim() || product.name?.trim() || desk.catalogLoading)}
                  <div class="suggestion-menu supplier-suggestion-menu"><span class="muted cost-empty" role="status">{desk.catalogLoading ? '成本库加载中…' : '暂无匹配供应商，可手填'}</span></div>
                {/if}
              </div>
            </div>
            <div class="product-field">
              <span class="product-field-label" aria-hidden="true">成本单价（元）</span>
              <input type="number" inputmode="decimal" min="0" step="any" data-product-cost={i} value={costInputValue(product.cost_unit)} aria-label={`第 ${i + 1} 项成本单价（元）`} onfocus={() => desk.closeVendorPicker()} oninput={(event) => desk.updateProduct(i, 'cost_unit', event.currentTarget.value)} />
            </div>
            {#if extraCostCount(product) > 0}
              <div class="extra-cost-editor" class:selects-advance={extrasOnly} role="group" aria-labelledby={`extra-cost-${product.line_id}`}>
                <span class="extra-cost-label" id={`extra-cost-${product.line_id}`}>额外成本</span>
                <div class="extra-cost-list">
                  {#each product.extra_costs as extra, j (extra.line_id || j)}
                    <div class="extra-cost-row">
                      {#if extrasOnly}
                        <label class="extra-cost-advance-choice">
                          <input type="checkbox" data-extra-advance={i} aria-label={`第 ${i + 1} 项额外成本第 ${j + 1} 笔计入垫付`} checked={Boolean(extra.included_in_advance)} disabled={Boolean(reimbursement?.locked)} onchange={(event) => desk.updateExtraCost(i, j, 'included_in_advance', event.currentTarget.checked)} />
                          <span aria-hidden="true">垫付</span>
                        </label>
                      {/if}
                      <input value={extra.name || ''} aria-label={`第 ${i + 1} 项额外成本名称 ${j + 1}（选填）`} placeholder="费用名称（选填）" title="留空时使用产品名称" oninput={(e) => desk.updateExtraCost(i, j, 'name', e.currentTarget.value)} />
                      <input value={extra.vendor || ''} aria-label={`第 ${i + 1} 项额外成本供应商 ${j + 1}`} placeholder="供应商" oninput={(e) => desk.updateExtraCost(i, j, 'vendor', e.currentTarget.value)} />
                      <input type="number" inputmode="decimal" min="0" step="0.01" data-extra-amount={`${i}:${j}`} value={extra.amount ?? ''} aria-label={`第 ${i + 1} 项额外成本金额 ${j + 1}`} placeholder="金额（元）" oninput={(e) => desk.updateExtraCost(i, j, 'amount', e.currentTarget.value)} />
                      <button type="button" class="delete-action" aria-label={`删除第 ${i + 1} 项的第 ${j + 1} 条额外成本`} disabled={Boolean(extrasOnly && reimbursement?.locked && extra.included_in_advance)} title={extrasOnly && reimbursement?.locked && extra.included_in_advance ? '请在报销流程中处理关联报销' : '删除额外成本'} onclick={() => desk.removeExtraCost(i, j)}><Trash2 size={14} /></button>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
            <div class="product-row-footer">
              <div class="row-cost-summary">
                <span class="row-cost-total">本行总成本 <b>¥{totalCost.toFixed(2)}</b></span>
                <span>其中额外成本 <b>¥{extraCost.toFixed(2)}</b></span>
                {#if showAdvanceNote}
                  <span class="row-advance-detail" id={advanceNoteId} title={reimbursement?.locked ? '请在报销流程中处理关联报销' : undefined}>
                    {#if reimbursement}{reimbursement.status}{#if showAmount || advanceHint} · {/if}{/if}
                    {#if showAmount}{fixedReimbursement ? '报销金额' : '垫付金额'} <b>¥{displayAmount.toFixed(2)}</b>{#if advanceHint} · {/if}{/if}
                    {advanceHint}
                    {#if reimbursement?.locked}<span class="visually-hidden">请在报销流程中处理关联报销</span>{/if}
                  </span>
                {/if}
              </div>
              <div class="row-actions">
                <div class="advance-controls">
                  <button type="button" role="switch" aria-checked={Boolean(product.advance)} aria-label={`第 ${i + 1} 项个人垫付`} aria-describedby={showAdvanceNote ? advanceNoteId : undefined} class="advance-switch" class:is-on={Boolean(product.advance)} disabled={Boolean(reimbursement?.locked)} onclick={() => desk.setProductAdvance(i, !product.advance)}>
                    <span class="advance-track" aria-hidden="true"><span class="advance-thumb"></span></span>个人垫付
                  </button>
                  {#if product.advance}
                    <select class="advance-scope-control" aria-label={`第 ${i + 1} 项垫付范围`} value={product.advance_scope || 'line'} disabled={Boolean(reimbursement?.locked)} onchange={(event) => desk.setProductAdvanceScope(i, event.currentTarget.value as OrderAdvanceScope)}>
                      <option value="line">整行成本</option>
                      <option value="extras">额外成本</option>
                    </select>
                  {/if}
                </div>
                <button type="button" class="extra-cost-toggle" data-add-extra={i} aria-label={`为第 ${i + 1} 项添加额外成本`} onclick={() => addExtraCost(i, extraCostCount(product))}><Plus size={15} /><span>添加额外成本</span>{#if extraCostCount(product) > 0}<span class="extra-cost-count">{extraCostCount(product)}</span>{/if}</button>
                <div class="row-secondary-actions">
                  <button type="button" class="remark-toggle" class:has-content={Boolean(String(product.remark || '').trim())} class:is-open={remarkVisible(product)} aria-expanded={remarkVisible(product)} aria-label={`第 ${i + 1} 项行备注`} title={remarkVisible(product) ? '收起行备注' : '添加行备注（选填）'} onclick={() => toggleRemark(product, i)}><MessageSquareText size={15} /></button>
                  <button type="button" class="delete-action" disabled={Boolean(reimbursement?.locked)} onclick={() => desk.removeProduct(i)} aria-label={`删除第 ${i + 1} 项产品`} title={reimbursement?.locked ? '请先在报销流程中处理关联报销' : '删除产品'}><Trash2 size={15}/></button>
                </div>
              </div>
            </div>
            {#if remarkVisible(product)}
              <input class="product-remark-field" data-remark-index={i} aria-label={`第 ${i + 1} 项行备注`} title="行备注（选填）" value={product.remark || ''} oninput={(e) => desk.updateProduct(i, 'remark', e.currentTarget.value)} placeholder="行备注（选填）" />
            {/if}
          </div>
        </div>
      {:else}<p class="empty-table">请添加至少一项产品</p>{/each}
    </div>
    <div class="form-grid"><label class="full">订单备注 / 交付说明<textarea bind:value={desk.note} placeholder="整单级说明：交付口径、来源或其他需要留痕的信息；单行说明请点每行右侧的备注图标填写"></textarea></label>
      <div class="full upload-field">
        <span class="upload-label">备注附件 <small class="optional-mark">支持图片和 PDF，单个不超过 10MB</small></span>
        <div class="upload-row">
          <label class="upload-action"><Paperclip size={14}/>选择文件<input type="file" accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.pdf" multiple disabled={desk.uploadingFiles} onchange={desk.onNoteFilesChange} /></label>
          <span class="field-hint">{desk.noteFiles.length ? `已选择 ${desk.noteFiles.length} 个文件，保存订单时上传` : "甲方的初始要求以及素材"}</span>
        </div>
        {#if desk.noteFiles.length}
          <ul class="upload-list">{#each desk.noteFiles as file, i}<li><button class="upload-name local-preview-action" type="button" onclick={() => desk.openLocalAttachmentPreview(file)} title="在当前页面预览"><FileText size={13}/>{file.name}</button><small>{desk.formatFileSize(file.size)}</small><button type="button" class="upload-remove" aria-label={`移除 ${file.name}`} onclick={() => desk.removeNoteFile(i)}><X size={13}/></button></li>{/each}</ul>
        {/if}
      </div>
    </div>
    <div class="form-footer"><span>至少填写一项产品。选择产品名称后会按同名成本库带出供应商和成本单价，同名有多个时请在供应商列选择；供应商列也会按产品名称分词推荐候选。保存后，可在「我的报销」为新增垫付上传证明。</span><div class="submit-dropdown"><button class="primary-action" disabled={desk.busy || desk.uploadingFiles || !desk.customerId}>{desk.busy || desk.uploadingFiles ? "保存中..." : "保存订单"}</button></div></div>
  </form>
</section>

{#if specEditor}
  <div class="project-modal-backdrop spec-editor-backdrop">
    <div class="project-modal spec-editor-modal" role="dialog" aria-modal="true" aria-labelledby="spec-editor-title" aria-describedby="spec-editor-product">
      <div class="project-modal-head">
        <div>
          <h2 id="spec-editor-title">规格和技术要求</h2>
          <span id="spec-editor-product" title={specEditor.productLabel}>{specEditor.productLabel}</span>
        </div>
        <button class="icon-control" type="button" aria-label="关闭规格编辑" onclick={closeSpecEditor}><X size={18} /></button>
      </div>
      <div class="project-modal-body">
        <textarea class="spec-editor-textarea" aria-labelledby="spec-editor-title" bind:value={specEditor.draft} use:showSpecFromStart placeholder="规格和技术要求，可换行"></textarea>
      </div>
      <div class="project-modal-footer">
        <button class="outline-action" type="button" onclick={closeSpecEditor}>取消</button>
        <button class="primary-action" type="button" onclick={applySpecEditor}>完成</button>
      </div>
    </div>
  </div>
{/if}
