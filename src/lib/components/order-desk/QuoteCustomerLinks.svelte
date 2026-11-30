<script lang="ts">
  import { getContext } from 'svelte';
  import { Plus, X } from 'lucide-svelte';
  import { catalogSourceTitle, type CatalogSource, type CustomerProfile } from './catalog-types';
  const desk = getContext<any>('order-desk');
  let { sourceId = '', profile, profiles, sources, loading, loadError, onclose }: {
    sourceId?: string;
    profile?: CustomerProfile;
    profiles: CustomerProfile[];
    sources: CatalogSource[];
    loading: boolean;
    loadError: string;
    onclose: () => void;
  } = $props();
  const source = $derived(sources.find((item) => item.id === sourceId));
  const linkedCustomers = $derived(profiles.filter((item) => source?.customer_ids.includes(item.id)));
  const customerOptions = $derived(profiles.filter((item) => !source?.customer_ids.includes(item.id)));
  const quoteOptions = $derived(sources.filter((item) => profile && !item.customer_ids.includes(profile.id)));
  const options = $derived(profile
    ? quoteOptions.map((item) => ({ id: item.id, label: catalogSourceTitle(item) }))
    : customerOptions.map((item) => ({ id: item.id, label: item.name })));
  let selected = $state('');
  let saving = $state(false);
  let error = $state('');

  async function changeLink(id: string, linked: boolean) {
    if (saving || !id) return;
    saving = true;
    error = '';
    try {
      await desk.updateQuoteCustomer(profile ? id : sourceId, profile?.id || id, linked);
      if (linked) {
        selected = '';
        if (profile) onclose();
      }
    } catch (reason) {
      error = reason instanceof Error ? reason.message : '报价库关联更新失败';
    } finally {
      saving = false;
    }
  }
</script>

<div class="project-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget && !saving) onclose(); }}>
  <div class="project-modal" role="dialog" aria-modal="true" aria-labelledby="quote-link-title">
    <div class="project-modal-head">
      <div><h2 id="quote-link-title">{profile ? '添加报价' : '使用此报价库的客户'}</h2><span>{profile?.name || (source ? catalogSourceTitle(source) : '')}</span></div>
      <button class="icon-control" type="button" aria-label="关闭报价库关联" disabled={saving} onclick={onclose}><X size={18} /></button>
    </div>
    <div class="project-modal-body quote-link-body">
      {#if error || loadError}<p class="field-hint is-error" role="alert">{error || loadError}</p>{/if}
      {#if loading}<p class="field-hint" role="status">正在加载客户…</p>
      {:else if !profile && !loadError}
        {#if linkedCustomers.length}
          <ul class="quote-link-list">
            {#each linkedCustomers as customer (customer.id)}
              <li><span>{customer.name}</span>{#if desk.canManageCatalog}<button class="icon-control" type="button" title="移除关联" aria-label={`移除 ${customer.name} 的关联`} disabled={saving} onclick={() => changeLink(customer.id, false)}><X size={16} /></button>{/if}</li>
            {/each}
          </ul>
        {:else}<p class="field-hint">暂无客户使用此报价库。</p>{/if}
      {/if}
      {#if desk.canManageCatalog && !loading && !loadError}
        {#if options.length}
          <form class="quote-link-picker" onsubmit={(event) => { event.preventDefault(); changeLink(selected, true); }}>
            <select bind:value={selected} aria-label={profile ? '选择报价库' : '选择客户'} disabled={saving} required>
              <option value="">{profile ? '选择报价库' : '选择客户'}</option>
              {#each options as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
            </select>
            <button class="primary-action" type="submit" disabled={!selected || saving}><Plus size={15} />{profile ? '添加报价' : '添加客户'}</button>
          </form>
        {:else if profile}<p class="field-hint">{sources.length ? '现有报价库均已关联。' : '请先在「报价库」上传报价表。'}</p>
        {/if}
      {/if}
    </div>
  </div>
</div>
