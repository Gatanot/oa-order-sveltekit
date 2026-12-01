<script lang="ts">
  import { getContext } from "svelte";
  import { Banknote, Check, ChevronLeft, ChevronRight, Download, Info, ListChecks, Paperclip, Plus, RefreshCw, Trash2, X } from "lucide-svelte";
  import OrderRowActions from '../OrderRowActions.svelte';
  import OrderListFilters from '../OrderListFilters.svelte';
  import ReimbursementStatus from '../ReimbursementStatus.svelte';
  import { formatDateInBizTZ } from '$lib/time';
  import { pairOrderCosts } from '$lib/order-lines';
  const desk = getContext<any>("order-desk");
  let columnSettingsEl = $state<HTMLDetailsElement | null>(null);
  let refreshing = $state(false);
  let statisticsExpanded = $state(false);
  async function refreshOrders() {
    refreshing = true;
    try { await desk.refresh(); }
    catch (reason) { desk.notify(reason instanceof Error ? reason.message : '刷新失败', true); }
    finally { refreshing = false; }
  }
  function closeColumnSettingsOnOutsideClick(event: MouseEvent) {
    if (!columnSettingsEl?.open) return;
    if (columnSettingsEl.contains(event.target as Node)) return;
    columnSettingsEl.open = false;
  }
  const designAttachments = $derived((desk.detailAttachments as any[]).filter((file: any) => file.attachment_kind === "design"));
  const noteAttachments = $derived((desk.detailAttachments as any[]).filter((file: any) => file.attachment_kind !== "design"));
  const allPageSelected = $derived(desk.pagedOrders.length > 0 && desk.pagedOrders.every((order: any) => desk.bulkOrderIds.includes(order.id)));
  const somePageSelected = $derived(desk.pagedOrders.some((order: any) => desk.bulkOrderIds.includes(order.id)));
  const hasExtraColumns = $derived(desk.visibleOrderColumns.some((key: string) => ['source', 'designer', 'creator', 'delivery'].includes(key)));
  const hasFilters = $derived([desk.search, desk.filterCustomer, desk.filterProject, desk.filterPayment, desk.filterFrom, desk.filterTo, desk.filterDesigner, desk.filterPlanner, desk.filterOwner, desk.filterCreator].some(Boolean));
  // 详情按「下单明细」展示：主成本并入产品行；额外成本按所属产品行展示并计入该行成本；只有成本没有产品的历史行单独保留。
  const detailLines = $derived.by(() => {
    const order = desk.detailOrder;
    if (!order) return [];
    const { pairs, remaining } = pairOrderCosts((order.products || []) as any[], (order.costs || []) as any[]);
    const lineTotal = (item: any) => Number(item.subtotal ?? Number(item.quantity || 0) * Number(item.unit_price ?? item.cost_unit ?? 0));
    const lines = pairs.map(({ product, cost }) => {
      const primaryCost = cost ? lineTotal(cost) : 0;
      const extraCosts = (product.extra_costs || []).map((extra: any) => ({
        name: extra.name || product.name,
        vendor: extra.vendor || '',
        amount: Number(extra.amount ?? extra.subtotal ?? Number(extra.quantity || 0) * Number(extra.unit_price || 0)),
        advanced: Boolean(product.advance && product.advance_scope === 'extras' && extra.included_in_advance)
      }));
      const extraCost = extraCosts.reduce((sum: number, extra: any) => sum + extra.amount, 0);
      return {
        line_id: product.line_id,
        name: product.name,
        specification: product.specification || '',
        quantity: product.quantity,
        unit: product.unit || '项',
        unit_price: Number(product.unit_price || 0),
        subtotal: lineTotal(product),
        vendor: cost?.vendor || '',
        cost: primaryCost + extraCost,
        extra_cost: extraCost,
        extra_costs: extraCosts,
        advance: product.advance ? (product.advance_scope === 'extras' ? '额外成本垫付' : '已垫付') : '',
        remark: product.remark || ''
      };
    });
    for (const cost of remaining) {
      lines.push({ line_id: cost.id, name: cost.name, specification: '', quantity: cost.quantity, unit: cost.unit || '项', unit_price: 0, subtotal: 0, vendor: cost.vendor || '', cost: lineTotal(cost), extra_cost: 0, extra_costs: [], advance: '', remark: '' });
    }
    return lines;
  });
  function activateRow(order: any) {
    if (desk.bulkMode) desk.toggleBulkOrder(order.id);
    else desk.openDetail(order);
  }
  function openRow(event: KeyboardEvent, order: any) {
    if ((event.target as HTMLElement).closest("button, input, select, a")) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      activateRow(order);
    }
  }
</script>

<svelte:window onclick={closeColumnSettingsOnOutsideClick} />

<section class="page-section order-overview">
  {#if desk.detailOrder}
    <div class="detail-card">
      <div class="section-heading"><div><p class="section-kicker">订单详情</p><h2>{desk.detailOrder.code}</h2><span>{desk.detailOrder.customer_name} · {desk.detailOrder.project_name}</span></div><div class="top-actions"><button class="outline-action" onclick={() => desk.navigate('/orders')}>返回列表</button>{#if desk.canCompleteOrder(desk.detailOrder)}<button class="primary-action" onclick={() => desk.openCompleteOrder(desk.detailOrder)}>标记完成</button>{/if}{#if desk.canWrite}<button class="outline-action" onclick={() => desk.editOrder(desk.detailOrder)}>编辑订单</button>{/if}</div></div>
      <div class="info-grid"><div><small>订单来源</small><b>{desk.detailOrder.order_source || "—"}</b></div><div><small>录入人 / 开单员</small><b>{desk.detailOrder.created_by || "—"}</b></div><div><small>指定设计师</small><b>{desk.detailOrder.designer || "—"}</b></div><div><small>指定策划人</small><b>{desk.detailOrder.planner || "—"}</b></div><div><small>项目负责人</small><b>{desk.detailOrder.project_owner || "—"}</b></div><div><small>执行公司</small><b>{desk.detailOrder.execution_company || "—"}</b></div><div><small>下单日期</small><b>{desk.detailOrder.order_date}</b></div><div><small>交货日期</small><b>{desk.detailOrder.delivery_date || "—"}</b></div><div><small>状态</small><b>{desk.detailOrder.status}</b></div><div><small>结款状态</small><b>{desk.detailOrder.payment_status || "未结款"}</b></div><div><small>销售总额</small><b>{desk.money(desk.detailOrder.quote_amount)}</b></div><div><small>制作成本</small><b>{desk.money(desk.detailOrder.cost_amount)}</b></div><div><small>关联报销</small><b>{desk.money((desk.detailOrder.advances || []).reduce((sum: number, item: any) => sum + Math.round(Number(item.amount || 0) * 100), 0))}</b></div><div><small>预计毛利</small><b>{desk.money(desk.detailOrder.quote_amount - desk.detailOrder.cost_amount - (desk.detailOrder.advances || []).reduce((sum: number, item: any) => sum + Math.round(Number(item.amount || 0) * 100), 0))}</b></div></div>
      <h3>下单明细</h3>{#if desk.detailLinesLoading}<p class="empty-table">下单明细加载中...</p>{:else}<div class="table-panel"><div class="table-scroll"><table><thead><tr><th>序号</th><th>产品名称</th><th>规格和技术要求</th><th>数量</th><th>单位</th><th>单价</th><th>小计</th><th>供应商</th><th>成本</th><th>个人垫付</th></tr></thead><tbody>{#each detailLines as line, i}<tr><td>{i + 1}</td><td>{line.name}</td><td class="detail-spec">{line.specification || "—"}{#if line.remark}<small class="detail-remark">备注：{line.remark}</small>{/if}</td><td>{line.quantity}</td><td>{line.unit}</td><td>{line.unit_price.toFixed(2)}</td><td>{line.subtotal.toFixed(2)}</td><td>{line.vendor || "—"}{#each line.extra_costs as extra}<small class="detail-remark extra-cost-detail">补充：{extra.vendor || extra.name || "未填供应商"} ¥{extra.amount.toFixed(2)}{#if extra.advanced} · 垫付{/if}</small>{/each}</td><td>{line.cost.toFixed(2)}{#if line.extra_cost > 0}<small class="detail-remark">含额外成本 {line.extra_cost.toFixed(2)}</small>{/if}</td><td>{#if line.advance}<span class="advance-detail">{line.advance}</span>{:else}—{/if}</td></tr>{/each}</tbody></table></div></div>{/if}
      <h3>关联报销</h3>{#if desk.detailLinesLoading}<p class="empty-table">关联报销加载中...</p>{:else if desk.detailOrder.advances?.length}<div class="table-panel"><div class="table-scroll"><table><thead><tr><th>报销人</th><th>报销物品</th><th>垫付日期</th><th>金额</th><th>发票</th><th>状态</th></tr></thead><tbody>{#each desk.detailOrder.advances as advance}<tr><td>{advance.employee || desk.detailOrder.designer || "—"}</td><td>{advance.item || "—"}</td><td>{advance.date || desk.detailOrder.order_date}</td><td>{Number(advance.amount || 0).toFixed(2)}</td><td>{#if advance.attachment_id}<button class="attachment-link" type="button" onclick={() => desk.openAttachmentPreview(desk.reimbursementAttachmentUrl(advance.attachment_id), advance.invoice || '发票附件')}>{advance.invoice || "查看发票"}</button>{:else}{advance.invoice || "未上传"}{/if}</td><td><ReimbursementStatus status={advance.status || "待审核"} approvers={advance.current_approvers} usingDefault={advance.using_default_approvers} /></td></tr>{/each}</tbody></table></div></div>{:else}<p class="empty-table">本订单暂无关联报销，可在“我的报销”中发起报销并关联此订单。</p>{/if}
      <h3>备注 / 制作说明</h3><div class="order-note">{desk.detailOrder.note || "暂无备注。"}</div>
      <h3>设计图</h3>
      {#if desk.detailAttachmentsLoading}<p class="empty-table">设计图加载中...</p>
      {:else if designAttachments.length}
        <ul class="attachment-list">{#each designAttachments as file}<li>
            <button class="attachment-link" type="button" onclick={() => desk.openAttachmentPreview(desk.attachmentUrl(file.id), file.file_name, file.mime_type)} title="在当前页面预览设计图">
              <Paperclip size={14} />
              <span class="attachment-name">{file.file_name}</span>
              <small>{file.mime_type === "application/pdf" ? "PDF" : "图片"} · {desk.formatFileSize(file.file_size)}</small>
            </button>
            <span class="attachment-date">{formatDateInBizTZ(file.created_at)}</span>
            {#if desk.canDeleteOrderAttachment(desk.detailOrder)}<button class="attachment-remove" type="button" title="删除该附件" aria-label={`删除附件 ${file.file_name}`} disabled={desk.busy} onclick={() => desk.deleteOrderAttachment(file)}><Trash2 size={13} /></button>{/if}
          </li>{/each}</ul>
      {:else}<p class="empty-table">暂无设计图。设计师完成订单时需上传设计图。</p>{/if}
      <h3>备注附件</h3>
      {#if desk.detailAttachmentsLoading}<p class="empty-table">附件加载中...</p>
      {:else if noteAttachments.length}
        <ul class="attachment-list">{#each noteAttachments as file}<li>
            <button class="attachment-link" type="button" onclick={() => desk.openAttachmentPreview(desk.attachmentUrl(file.id), file.file_name, file.mime_type)} title="在当前页面预览附件">
              <Paperclip size={14} />
              <span class="attachment-name">{file.file_name}</span>
              <small>{file.mime_type === "application/pdf" ? "PDF" : "图片"} · {desk.formatFileSize(file.file_size)}</small>
            </button>
            <span class="attachment-date">{formatDateInBizTZ(file.created_at)}</span>
            {#if desk.canDeleteOrderAttachment(desk.detailOrder)}<button class="attachment-remove" type="button" title="删除该附件" aria-label={`删除附件 ${file.file_name}`} disabled={desk.busy} onclick={() => desk.deleteOrderAttachment(file)}><Trash2 size={13} /></button>{/if}
          </li>{/each}</ul>
      {:else}<p class="empty-table">本订单暂无附件。</p>{/if}
    </div>
  {:else}
  <div class="section-heading">
    <div>
      <p class="section-kicker">订单管理</p>
      <h2>订单列表</h2>
    </div>
    <div class="heading-actions">
      <button class="icon-control" class:refreshing title="刷新数据" aria-label="刷新数据" aria-busy={refreshing} disabled={desk.busy || refreshing} onclick={refreshOrders}><RefreshCw size={17} /></button>
      {#if desk.canWrite}<button class="primary-action" onclick={() => desk.navigate("/orders/new")}><Plus size={16} />新增订单</button>{/if}
    </div>
  </div>
  <OrderListFilters />
  {#if desk.showOrderStatistics}
  <section class="order-statistics" aria-label="筛选订单统计">
    <div class="order-statistics-head"><span aria-live="polite">当前筛选结果 · {desk.filteredOrders.length} 笔订单</span><button class="statistics-help" type="button" aria-label="统计说明" aria-expanded={statisticsExpanded} aria-controls="order-statistics-description" onclick={() => statisticsExpanded = !statisticsExpanded} title="统计覆盖当前筛选的全部订单，包含其他分页。预计毛利 = 销售总额 - 制作成本 - 关联报销金额；毛利率按销售总额计算。未结款金额为标记未结款的订单销售总额。">统计说明<Info size={14} /></button></div>
    {#if statisticsExpanded}<p id="order-statistics-description" class="order-statistics-description">统计覆盖当前筛选的全部订单，包含其他分页。预计毛利 = 销售总额 − 制作成本 − 关联报销金额；毛利率按销售总额计算。未结款金额为标记未结款的订单销售总额。</p>{/if}
    <div class="summary-row summary-row-five">
    <div><span>销售总额</span><b>{desk.money(desk.totalQuote)}</b></div>
    <div><span>制作成本</span><b>{desk.money(desk.totalCost)}</b></div>
    <div><span>报销金额</span><b>{desk.money(desk.totalAdvance)}</b></div>
    <div><span>预计毛利</span><b class="positive">{desk.money(desk.totalQuote - desk.totalCost - desk.totalAdvance)}</b><small>毛利率 {desk.totalQuote ? ((desk.totalQuote - desk.totalCost - desk.totalAdvance) / desk.totalQuote * 100).toFixed(1) : "0.0"}%</small></div>
    <div><span>未结款金额</span><b>{desk.money(desk.totalUnpaid)}</b></div>
    </div>
  </section>
  {/if}
  <div class="table-tools">
    <div class="order-table-heading"><h3>订单明细</h3><span class="filter-result" aria-live="polite">共 {desk.filteredOrders.length} 笔，第 {desk.orderPage} / {desk.orderPageCount} 页</span></div>
    <div class="table-actions">
      <select class="order-sort-select" aria-label="订单排序" bind:value={desk.orderSort} disabled={desk.bulkRunning}><option value="date_desc">日期：新到旧</option><option value="date_asc">日期：旧到新</option><option value="delivery_asc">交货日期：近到远</option><option value="quote_desc">报价：高到低</option><option value="quote_asc">报价：低到高</option></select>
      {#if !desk.bulkMode && (desk.canExportOrders || desk.canManageOrders)}<button class="outline-action" type="button" disabled={desk.busy} onclick={() => desk.setBulkMode(true)}><ListChecks size={16} />批量处理</button>{/if}
      <details class="column-settings" bind:this={columnSettingsEl}><summary>显示字段</summary><div class="column-menu">{#each desk.orderColumnOptions as option}<label><input type="checkbox" checked={desk.visibleOrderColumns.includes(option[0])} onchange={() => desk.toggleOrderColumn(option[0])} />{option[1]}</label>{/each}</div></details>
    </div>
  </div>
  {#if desk.bulkMode}
    <div class="order-bulk-toolbar" aria-label="批量订单操作" aria-busy={desk.bulkRunning}>
      <label class="bulk-page-select"><input type="checkbox" aria-label="全选当前页" checked={allPageSelected} indeterminate={somePageSelected && !allPageSelected} disabled={desk.bulkRunning} onchange={() => desk.toggleBulkPage()} /><span>全选当前页</span></label>
      <span class="bulk-count" aria-live="polite">已选 {desk.bulkOrderIds.length} 项</span>
      <div class="bulk-actions">
        {#if desk.canExportOrders}<button class="outline-action" disabled={!desk.bulkOrderIds.length || desk.busy} onclick={() => desk.openExport(desk.bulkOrderIds)}><Download size={16} />导出</button>{/if}
        {#if desk.canManageOrders}<button class="outline-action" disabled={!desk.bulkOrderIds.length || desk.busy} onclick={() => desk.runBulkOrders('已结款')}><Banknote size={16} />标记已结款</button><button class="outline-action" disabled={!desk.bulkOrderIds.length || desk.busy} onclick={() => desk.runBulkOrders('未结款')}><Banknote size={16} />标记未结款</button>{/if}
        {#if desk.canDeleteOrders}<button class="delete-action" disabled={!desk.bulkOrderIds.length || desk.busy} onclick={() => desk.runBulkOrders('delete')}><Trash2 size={16} />删除</button>{/if}
        <button class="outline-action" disabled={desk.bulkRunning} onclick={() => desk.setBulkMode(false)}><X size={16} />退出批量</button>
      </div>
      {#if desk.bulkRunning}<span class="bulk-progress" role="status">已处理 {desk.bulkProgress} 笔</span>{/if}
    </div>
    {#if desk.bulkResult}
      <div class="bulk-result" role="status">
        <span>成功 {desk.bulkResult.success} 笔，失败 {desk.bulkResult.failed.length} 笔</span>
        {#if desk.bulkResult.refreshError}<span class="bulk-error">数据刷新失败：{desk.bulkResult.refreshError}</span>{/if}
        {#if desk.bulkResult.failed.length}<details><summary>失败详情</summary><ul>{#each desk.bulkResult.failed as item}<li>{item.code}：{item.message}</li>{/each}</ul></details>{/if}
      </div>
    {/if}
  {/if}
  <div class="table-panel desktop-order-table" class:extra-columns={hasExtraColumns}>
    <div class="table-scroll">
      <table class="order-list-table">
        <thead
          ><tr
            ><th class="order-index-column">{#if desk.bulkMode}<input type="checkbox" aria-label="全选当前页订单" checked={allPageSelected} indeterminate={somePageSelected && !allPageSelected} disabled={desk.bulkRunning} onchange={() => desk.toggleBulkPage()} />{:else}序号{/if}</th><th class="order-project-column">项目 / 客户</th><th class="order-info-column">订单信息</th>{#if desk.visibleOrderColumns.includes("source")}<th>订单来源</th>{/if}{#if desk.visibleOrderColumns.includes("designer")}<th>设计师</th>{/if}{#if desk.visibleOrderColumns.includes("owner")}<th class="order-person-column">负责人</th>{/if}{#if desk.visibleOrderColumns.includes("quote")}<th class="order-money-column">报价</th>{/if}{#if desk.visibleOrderColumns.includes("cost")}<th class="order-money-column">成本</th>{/if}{#if desk.visibleOrderColumns.includes("creator")}<th>录入人</th>{/if}{#if desk.visibleOrderColumns.includes("date")}<th class="order-date-column">日期</th>{/if}{#if desk.visibleOrderColumns.includes("delivery")}<th>交货日期</th>{/if}{#if desk.visibleOrderColumns.includes("payment")}<th class="order-payment-column">结款状态</th>{/if}{#if desk.visibleOrderColumns.includes("status")}<th class="order-status-column">状态</th>{/if}<th class="order-action-column">操作</th></tr
          ></thead
        ><tbody
          >{#each desk.pagedOrders as order, i}<tr class="order-click-row" class:bulk-selected={desk.bulkMode && desk.bulkOrderIds.includes(order.id)} aria-pressed={desk.bulkMode ? desk.bulkOrderIds.includes(order.id) : undefined} tabindex="0" role="button" aria-label={`查看订单 ${order.service_name}`} onclick={() => activateRow(order)} onkeydown={(event) => openRow(event, order)}><td class="order-index-column">{#if desk.bulkMode}<input type="checkbox" aria-label={`选择订单 ${order.code}`} checked={desk.bulkOrderIds.includes(order.id)} disabled={desk.bulkRunning} onchange={() => desk.toggleBulkOrder(order.id)} onclick={(event) => event.stopPropagation()} />{:else}{(desk.orderPage - 1) * desk.orderPageSize + i + 1}{/if}</td><td class="order-project-column" title={`${order.project_name} · ${order.customer_name}`}
                ><b>{order.project_name}</b><small>{order.customer_name}</small
                ></td
              ><td class="order-info-column"
                title={`${order.service_name} · ${order.code}`}><b>{order.service_name}</b><small
                  >{order.code} · {order.quantity}{order.unit}</small
                ></td
              >{#if desk.visibleOrderColumns.includes("source")}<td title={order.order_source || "—"}>{order.order_source || "—"}</td>{/if}{#if desk.visibleOrderColumns.includes("designer")}<td title={order.designer || "—"}>{order.designer || "—"}</td>{/if}{#if desk.visibleOrderColumns.includes("owner")}<td class="order-person-column" title={order.project_owner || "未分配"}>{order.project_owner || "未分配"}</td>{/if}{#if desk.visibleOrderColumns.includes("quote")}<td class="money order-money-column">{desk.money(order.quote_amount)}</td>{/if}{#if desk.visibleOrderColumns.includes("cost")}<td class="money cost order-money-column">{desk.money(order.cost_amount)}</td>{/if}{#if desk.visibleOrderColumns.includes("creator")}<td>{order.created_by}</td>{/if}{#if desk.visibleOrderColumns.includes("date")}<td class="order-date-column">{order.order_date}</td>{/if}{#if desk.visibleOrderColumns.includes("delivery")}<td>{order.delivery_date || "—"}</td>{/if}{#if desk.visibleOrderColumns.includes("payment")}<td class="order-payment-column">{order.payment_status || "未结款"}</td>{/if}{#if desk.visibleOrderColumns.includes("status")}<td class="order-status-column"
                ><span class="status-dot">{order.status}</span
                >{#if order.reimbursement_status === "待审核" || order.reimbursement_status === "待打款"}<small
                    class="status-dot">需报销</small
                  >{/if}</td>{/if}<td class="order-action-column"><OrderRowActions {order} /></td></tr
            >{:else}<tr
              ><td colspan={4 + desk.visibleOrderColumns.length}
                ><div class="empty-table">
                  {hasFilters ? '没有匹配的订单' : '暂无订单'}
                  {#if hasFilters}<button class="outline-action" disabled={desk.bulkRunning} onclick={desk.resetOrderFilters}>清空筛选</button>{:else if desk.canWrite}<button class="primary-action" onclick={() => desk.navigate('/orders/new')}><Plus size={16} />新增订单</button>{/if}
                </div></td
              ></tr
            >{/each}</tbody
        >
      </table>
    </div>
  </div>
  <div class="mobile-order-list" aria-label="订单列表">
    {#each desk.pagedOrders as order}
      <!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
      <article class="mobile-order-card" class:bulk-selected={desk.bulkMode && desk.bulkOrderIds.includes(order.id)} aria-pressed={desk.bulkMode ? desk.bulkOrderIds.includes(order.id) : undefined} tabindex="0" role="button" aria-label={`查看订单 ${order.service_name}`} onclick={() => activateRow(order)} onkeydown={(event) => openRow(event, order)}>
        <div class="mobile-order-card-head">
          <div class="mobile-order-card-title"><b>{order.service_name}</b><small>{order.code} · {order.quantity}{order.unit}</small></div>
          {#if desk.bulkMode}<input type="checkbox" aria-label={`选择订单 ${order.code}`} checked={desk.bulkOrderIds.includes(order.id)} disabled={desk.bulkRunning} onchange={() => desk.toggleBulkOrder(order.id)} onclick={(event) => event.stopPropagation()} />{/if}
        </div>
        <div class="mobile-order-card-project"><b>{order.project_name}</b><span>{order.customer_name}</span></div>
        <div class="mobile-order-card-meta">
          <span><small>报价</small><b class="money">{desk.money(order.quote_amount)}</b></span>
          <span><small>成本</small><b class="money cost">{desk.money(order.cost_amount)}</b></span>
          <span><small>日期</small><b>{order.order_date}</b></span>
          <span><small>状态</small><b><span class="status-dot">{order.status}</span></b></span>
        </div>
        <div class="mobile-order-card-foot"><span>{order.payment_status || "未结款"}{order.reimbursement_status === "待审核" || order.reimbursement_status === "待打款" ? " · 需报销" : ""}</span><OrderRowActions {order} /></div>
      </article>
    {:else}
      <div class="empty-table">{hasFilters ? '没有匹配的订单' : '暂无订单'}{#if hasFilters}<button class="outline-action" disabled={desk.bulkRunning} onclick={desk.resetOrderFilters}>清空筛选</button>{:else if desk.canWrite}<button class="primary-action" onclick={() => desk.navigate('/orders/new')}><Plus size={16} />新增订单</button>{/if}</div>
    {/each}
  </div>
  {#if desk.orderPageCount > 1}
    <nav class="order-pagination" aria-label="订单分页">
      <button class="icon-control" title="上一页" aria-label="上一页" disabled={desk.orderPage === 1} onclick={() => desk.setOrderPage(desk.orderPage - 1)}><ChevronLeft size={17} /></button>
      <div class="order-page-numbers">
        {#each Array(desk.orderPageCount) as _, i}
          {@const page = i + 1}
          {#if page === 1 || page === desk.orderPageCount || Math.abs(page - desk.orderPage) <= 1}
            <button class:active={page === desk.orderPage} class="order-page-number" aria-label={`第 ${page} 页`} aria-current={page === desk.orderPage ? "page" : undefined} onclick={() => desk.setOrderPage(page)}>{page}</button>
          {:else if page === 2 || page === desk.orderPageCount - 1}
            <span class="order-page-ellipsis">…</span>
          {/if}
        {/each}
      </div>
      <button class="icon-control" title="下一页" aria-label="下一页" disabled={desk.orderPage === desk.orderPageCount} onclick={() => desk.setOrderPage(desk.orderPage + 1)}><ChevronRight size={17} /></button>
    </nav>
  {/if}
  {/if}
</section>
