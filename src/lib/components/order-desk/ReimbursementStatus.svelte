<script lang="ts">
  import { reimbursementApproverNames, reimbursementStatusText, type ReimbursementStatusApprover } from '$lib/reimbursement-status';

  let {
    status = '待审核',
    approvers = [],
    usingDefault = false,
    compact = false,
  }: {
    status?: string;
    approvers?: ReimbursementStatusApprover[];
    usingDefault?: boolean;
    compact?: boolean;
  } = $props();

  /* 每个节点使用主题中已有的语义色，避免三级审核全部显示成同一种黄色。 */
  const tones: Record<string, string> = {
    '待上传证明': 'proof',
    '待一级审核': 'review',
    '待二级审核': 'recheck',
    '待三级审核': 'confirm',
    '待执行': 'payment',
    '已执行': 'paid',
    '已打回': 'rejected'
  };
  const tone = $derived(tones[status] || 'pending');
  const label = $derived(reimbursementStatusText(status, approvers));
  const names = $derived(reimbursementApproverNames(approvers));
  const title = $derived(names.length
    ? `${status} · 当前审核人：${names.join('、')}${usingDefault ? '（默认）' : ''}`
    : status);
</script>

<span class={`status-dot reimbursement-status reimbursement-${tone}`} title={title} aria-label={title}>{label}</span>
