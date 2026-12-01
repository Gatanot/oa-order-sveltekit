import { reimbursementStatusCode, reimbursementStatusLabels } from "$lib/permissions";

export type ReimbursementStatusApprover = {
  name?: string | null;
  role?: string | null;
};

const reviewStatusCodes = new Set(["pending_review", "pending_recheck", "pending_confirmation"]);

export function reimbursementApproverNames(approvers?: ReimbursementStatusApprover[] | null): string[] {
  return [...new Set((approvers || []).map((approver) => String(approver?.name || "").trim()).filter(Boolean))];
}

/**
 * 审核节点的状态直接显示当前审核人，例如“张三审核”。
 * 没有审核人信息时退回中性的“待审核/待复核/待确认”，不再展示一级/二级/三级。
 */
export function reimbursementStatusText(
  status: unknown,
  approvers?: ReimbursementStatusApprover[] | null,
): string {
  const code = reimbursementStatusCode(status);
  if (reviewStatusCodes.has(code)) {
    const names = reimbursementApproverNames(approvers);
    if (names.length) {
      return `${names.length > 3 ? `${names[0]}等${names.length}人` : names.join("、")}审核`;
    }
    if (code === "pending_review") return "待审核";
    if (code === "pending_recheck") return "待复核";
    return "待确认";
  }
  return reimbursementStatusLabels[code] || String(status || "");
}
