<script lang="ts">
  import { getContext } from 'svelte';
  import { ChevronRight, Ellipsis, FileSpreadsheet, Pencil, Plus, Save, Search, Trash2, X } from 'lucide-svelte';
  import { api } from '$lib/api';
  import { catalogSourceTitle, type CatalogSource, type CustomerProfile } from './catalog-types';
  const desk = getContext<any>('order-desk');

  let { profiles, quoteSources, loading, loadError, reload, onOpenQuote, onAddQuote }: {
    profiles: CustomerProfile[];
    quoteSources: CatalogSource[];
    loading: boolean;
    loadError: string;
    reload: () => Promise<void>;
    onOpenQuote: (source: CatalogSource) => void;
    onAddQuote: (profile: CustomerProfile) => void;
  } = $props();
  type CustomerForm = Omit<CustomerProfile, 'id'>;
  const emptyForm = (): CustomerForm => ({ name: '', tax_no: '', contact: '', phone: '', address: '', bank_name: '', bank_account: '', note: '' });

  let saving = $state(false);
  let error = $state('');
  let success = $state('');
  let search = $state('');
  let formOpen = $state(false);
  let editingId = $state('');
  let form = $state<CustomerForm>(emptyForm());
  let expandedId = $state('');
  let menuPosition = $state({ top: 0, left: 0 });
  const quotesByCustomer = $derived.by(() => {
    const result = new Map<string, CatalogSource[]>();
    for (const source of quoteSources) {
      for (const id of source.customer_ids) {
        const quotes = result.get(id) ?? [];
        quotes.push(source);
        result.set(id, quotes);
      }
    }
    return result;
  });

  const visibleProfiles = $derived(profiles.filter((profile) => {
    const keyword = search.trim().toLowerCase();
    return !keyword || `${profile.name} ${profile.tax_no} ${profile.contact} ${profile.phone}`.toLowerCase().includes(keyword);
  }));

  function placeMenu(event: MouseEvent) {
    const trigger = event.currentTarget as HTMLButtonElement;
    const rect = trigger.getBoundingClientRect();
    menuPosition = {
      left: Math.max(8, rect.right - 176),
      top: rect.bottom + 94 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - 98)
    };
  }
  function startCreate() {
    error = ''; success = ''; editingId = ''; form = emptyForm(); formOpen = true;
  }
  function startEdit(profile: CustomerProfile) {
    error = ''; success = ''; editingId = profile.id;
    form = { name: profile.name, tax_no: profile.tax_no, contact: profile.contact, phone: profile.phone, address: profile.address, bank_name: profile.bank_name, bank_account: profile.bank_account, note: profile.note };
    formOpen = true;
  }
  function cancelForm() {
    if (saving) return;
    error = ''; editingId = ''; form = emptyForm(); formOpen = false;
  }
  async function save() {
    if (saving) return;
    if (!form.name.trim()) { error = '请填写客户名称'; return; }
    saving = true; error = ''; success = '';
    try {
      if (editingId) await api.patch('/api/customer-profiles', { id: editingId, ...form });
      else await api.post('/api/customer-profiles', { ...form });
      await reload();
      await desk.refresh();
      success = editingId ? '客户资料已保存' : '客户已新增';
      formOpen = false; editingId = ''; form = emptyForm();
    } catch (reason) {
      error = reason instanceof Error ? reason.message : '客户资料保存失败';
    } finally {
      saving = false;
    }
  }
  async function remove(profile: CustomerProfile) {
    if (saving) return;
    if (!await desk.requestConfirm('删除客户', `确定删除客户「${profile.name}」？已有订单、项目或报价库的客户不能删除。`)) return;
    saving = true; error = ''; success = '';
    try {
      await api.delete('/api/customer-profiles', { id: profile.id });
      await reload();
      await desk.refresh();
      if (expandedId === profile.id) expandedId = '';
      success = '客户已删除';
    } catch (reason) {
      error = reason instanceof Error ? reason.message : '客户删除失败';
    } finally {
      saving = false;
    }
  }

</script>

<section class="customer-manager" aria-label="客户资料">
  <div class="customer-manager-head">
    {#if !formOpen}
      <label class="search-field customer-search"><Search size={15} /><input bind:value={search} aria-label="搜索客户" placeholder="搜索客户名称、手机号或税号" /></label>
    {/if}
    {#if desk.canManageCatalog && !formOpen}
      <button class="primary-action" type="button" onclick={startCreate}><Plus size={15} />新增客户</button>
    {/if}
  </div>

  {#if error || loadError}<p class="customer-message error" role="alert">{error || loadError}</p>{/if}
  {#if success}<p class="customer-message success" role="status">{success}</p>{/if}

  {#if formOpen}
    <form class="customer-form" onsubmit={(event) => { event.preventDefault(); save(); }}>
      <div class="customer-form-head">
        <b>{editingId ? '编辑客户' : '新增客户'}</b>
        <button class="icon-control" type="button" title="关闭" aria-label="关闭客户表单" disabled={saving} onclick={cancelForm}><X size={16} /></button>
      </div>
      <label>客户名称 <em>*</em><input bind:value={form.name} maxlength="80" placeholder="例如：华东科技有限公司" required disabled={saving} /></label>
      <label>税号<input bind:value={form.tax_no} maxlength="40" placeholder="统一社会信用代码" disabled={saving} /></label>
      <label>联系人<input bind:value={form.contact} maxlength="40" placeholder="开票联系人" disabled={saving} /></label>
      <label>联系电话<input type="tel" bind:value={form.phone} maxlength="40" placeholder="手机号或座机" disabled={saving} /></label>
      <label>地址<input bind:value={form.address} maxlength="160" placeholder="开票地址" disabled={saving} /></label>
      <label>开户银行<input bind:value={form.bank_name} maxlength="80" placeholder="开户行名称" disabled={saving} /></label>
      <label>银行账号<input bind:value={form.bank_account} maxlength="60" placeholder="对公账号" disabled={saving} /></label>
      <label class="customer-form-wide">备注<textarea bind:value={form.note} maxlength="300" rows="2" placeholder="其他开票信息" disabled={saving}></textarea></label>
      <div class="customer-form-actions">
        <button class="outline-action" type="button" disabled={saving} onclick={cancelForm}>取消</button>
        <button class="primary-action" type="submit" disabled={saving || !form.name.trim()}><Save size={15} />{saving ? '保存中...' : '保存'}</button>
      </div>
    </form>
  {:else}
    <div class="table-panel catalog-register"><div class="table-scroll">
      <table aria-label="客户管理">
        <thead><tr><th scope="col">客户名称</th><th scope="col" class="catalog-phone-column">联系电话</th><th scope="col" class="catalog-quote-count-column">使用的报价库</th>{#if desk.canManageCatalog}<th scope="col" class="catalog-register-actions-column">操作</th>{/if}</tr></thead>
        <tbody>
          {#each visibleProfiles as profile (profile.id)}
            {@const quotes = quotesByCustomer.get(profile.id) ?? []}
            {@const expanded = expandedId === profile.id}
            {@const menuId = `customer-actions-${profile.id}`}
            <tr>
              <td><button class="link-action catalog-register-name" type="button" aria-expanded={expanded} onclick={() => expandedId = expanded ? '' : profile.id}><ChevronRight class={expanded ? 'is-expanded' : ''} size={15} /><span>{profile.name}</span></button></td>
              <td class="catalog-phone">{profile.phone || '—'}</td>
              <td>{quotes.length} 个</td>
              {#if desk.canManageCatalog}<td>
                <div class="catalog-register-actions">
                  <button class="icon-control" type="button" title="更多操作" aria-label={`${profile.name}的更多操作`} popovertarget={menuId} onclick={placeMenu}><Ellipsis size={18} /></button>
                  <div id={menuId} popover="auto" class="order-more-menu" style:left={`${menuPosition.left}px`} style:top={`${menuPosition.top}px`}>
                    <button type="button" popovertarget={menuId} popovertargetaction="hide" onclick={() => onAddQuote(profile)}><FileSpreadsheet size={15} />添加报价</button>
                    <button type="button" popovertarget={menuId} popovertargetaction="hide" onclick={() => startEdit(profile)}><Pencil size={15} />编辑信息</button>
                  </div>
                  <button class="delete-action" type="button" title="删除客户" aria-label={`删除客户 ${profile.name}`} disabled={saving} onclick={() => remove(profile)}><Trash2 size={15} /></button>
                </div>
              </td>{/if}
            </tr>
            {#if expanded}
              <tr class="customer-quote-row">
                <td colspan={desk.canManageCatalog ? 4 : 3}>
                  {#if quotes.length}
                    <ul aria-label={`${profile.name}使用的报价库`}>
                      {#each quotes as source (source.id)}
                        <li><button class="link-action catalog-register-name" type="button" onclick={() => onOpenQuote(source)}><FileSpreadsheet size={15} /><span>{catalogSourceTitle(source)}</span></button></li>
                      {/each}
                    </ul>
                  {:else}<span>尚未关联报价库</span>{/if}
                </td>
              </tr>
            {/if}
          {:else}
            <tr><td colspan={desk.canManageCatalog ? 4 : 3}><div class="empty-table">{loading ? '正在加载客户…' : search ? '没有匹配的客户。' : '暂无客户。'}</div></td></tr>
          {/each}
        </tbody>
      </table>
    </div></div>
  {/if}
</section>
