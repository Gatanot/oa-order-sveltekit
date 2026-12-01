import { onMount } from "svelte";
import { pushState, replaceState } from "$app/navigation";
import type * as XLSXType from "xlsx";
import type { PublicArtifactVisitor } from "$lib/artifact-visitor";
import { api, appPath, currentAppPath } from "$lib/api";
import { hasProductDetails, orderAdvanceAmount, orderLineAmount, pairOrderCosts, type OrderAdvanceScope } from "$lib/order-lines";
import { hasAnyRole, orderCreateRoles, orderDeleteRoles, orderExportRoles, orderManageRoles, orderViewAllRoles, reimbursementActionRoles, reimbursementViewAllRoles, catalogViewRoles, catalogManageRoles, employeeManageRoles, executionCompanyManageRoles } from "$lib/permissions";

const apiFetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const headers = new Headers(init?.headers);
  // sandbox iframe 可能使 multipart 上传的 Origin 为 null，用自定义头标记可信 fetch。
  if (typeof FormData !== "undefined" && init?.body instanceof FormData) headers.set("X-OA-Request", "1");
  return fetch(typeof input === "string" ? appPath(input) : input, { ...init, headers });
};

  type Customer = { id: string; name: string; contact: string };
  type Project = {
    id: string;
    customer_id: string;
    customer_name: string;
    name: string;
    owner: string;
    status: string;
  };
  type CatalogBase = {
    id: string;
    category: string;
    name: string;
    unit: string;
    specification?: string;
    item_no?: string;
    source_type?: string;
    raw_data?: string;
    source_id?: string;
    library_kind?: "quote" | "cost";
    source_owner?: string;
    source_library?: string;
    source_file?: string;
    library_file?: string;
  };
  type QuoteCatalog = CatalogBase & {
    price_incl_tax: number;
    max_price?: number;
    estimated_quantity?: string;
    customer_name?: string;
    project_name?: string;
    remark?: string;
  };
  type CostCatalog = CatalogBase & {
    cost_unit: number;
    supplier_name?: string;
    min_quantity?: string;
    remark?: string;
  };
  type SupplierOption = { vendor: string; cost?: CostCatalog };
  type ExecutionCompanyRow = { id: string; name: string; sort_order: number; created_at: string; updated_at: string };
  type Order = {
    id: string;
    code: string;
    customer_id: string;
    project_id: string;
    customer_name: string;
    project_name: string;
    project_owner: string;
    service_name: string;
    specification?: string;
    quantity: number;
    unit: string;
    quote_amount: number;
    cost_amount: number;
    order_date: string;
    created_by: string;
    status: string;
    reimbursement_status?: string;
    order_source?: string;
    designer?: string;
    designer_uid?: number | null;
    planner?: string;
    planner_uid?: number | null;
    delivery_date?: string;
    payment_status?: string;
    products?: Array<Record<string, any>>;
    costs?: Array<Record<string, any>>;
    advances?: Array<Record<string, any>>;
    // 列表投影里带的产品名/成本名搜索串，完整明细在打开详情或编辑时按需加载。
    search_text?: string;
    note: string;
  };
  type Reimbursement = Order & {
    reimbursement_status: string;
    attachment_count: number;
    department?: string;
    approval_layer?: number | null;
    current_approvers?: Array<{ uid: number | null; name: string; role?: string }>;
    using_default_approvers?: boolean;
    approval_history?: Array<{ id: string; layer: number; action: string; approver_uid: number | null; approver_name: string; comment: string; created_at: string }>;
    can_act?: boolean;
    can_reject?: boolean;
    next_status?: string | null;
    next_action_label?: string;
    reject_action_label?: string;
  };

const ARTIFACT_GATEWAY_HOSTS = new Set(["artifact.catsco.cc", "artifact.catsco.cn"]);
function isArtifactGatewayHost(): boolean {
  return typeof window !== "undefined" && ARTIFACT_GATEWAY_HOSTS.has(window.location.hostname);
}

export type Data = {
    today: string;
    customers: Customer[];
    projects: Project[];
    catalog?: { quote: QuoteCatalog[]; cost: CostCatalog[] };
    catalogSources?: Array<Record<string, any>>;
    employees: Array<{ catsco_uid: number; display_name: string; department: string; role: string }>;
    executionCompanies: ExecutionCompanyRow[];
    orders: Order[];
    reimbursements: Reimbursement[];
    reviewReimbursements: Reimbursement[];
    historyReimbursements: Reimbursement[];
    visitor: PublicArtifactVisitor;
    identity: { uid: number; username: string; displayName: string; role: string; department: string; active: boolean };
    canReviewReimbursements?: boolean;
    canViewAllReimbursements?: boolean;
  };


export function createOrderDesk(data: Data) {
  let view = $state<"overview" | "entry" | "catalog" | "reimbursements" | "review" | "history" | "employees">("overview");
  let workMode = $state<"view" | "entry" | "finance">(data.canReviewReimbursements || hasAnyRole(data.identity, reimbursementActionRoles) ? "finance" : "entry");
  let isEmbedded = $state(false);
  let onArtifactGateway = $state(false);
  let customers = $state(data.customers);
  let projects = $state(data.projects);
  let catalogQuote = $state<QuoteCatalog[]>(data.catalog?.quote || []);
  let catalogCost = $state<CostCatalog[]>(data.catalog?.cost || []);
  const catalogSuppliers = $derived(catalogCost.map((cost) => ({ cost, vendor: costVendorOf(cost) })).filter(({ vendor }) => vendor));
  let employees = $state(data.employees);
  let catalogSources = $state(data.catalogSources || []);
  // 报价库有近万条记录，不再随首屏下发：进到需要它的页面（报价库、订单录入）才拉取。
  let catalogLoaded = $state(Boolean(data.catalog));
  let catalogLoading = $state(false);
  let catalogRequest: Promise<void> | null = null;
  let orders = $state(data.orders);
  let reimbursements = $state(data.reimbursements);
  let reviewReimbursements = $state(data.reviewReimbursements);
  let historyReimbursements = $state(data.historyReimbursements || []);
  let reimbursementRefreshVersion = $state(0);
  let customerId = $state("");
  let projectId = $state("");
  let orderDate = $state(data.today);
  let createdBy = $state("");
  let note = $state("");
  let noteFiles = $state<File[]>([]);
  let deliveryDate = $state("");
  let orderSource = $state("");
  let designer = $state("");
  let designerUid = $state<number | null>(null);
  let planner = $state("");
  let plannerUid = $state<number | null>(null);
  let executionCompany = $state("");
  let executionCompanies = $state<ExecutionCompanyRow[]>(data.executionCompanies || []);
  let vendorPickerIndex = $state<number | null>(null);
  let paymentStatus = $state("未结款");
  let status = $state("已提交");
  let products = $state<Array<Record<string, any>>>([]);
  let editingOrderId = $state("");
  let submissionKey = $state("");
  let orderFormDirty = $state(false);
  let detailOrder = $state<any>(null);
  let detailAttachments = $state<any[]>([]);
  let detailAttachmentsLoading = $state(false);
  // 详情明细（产品行/成本行/关联报销）按需加载时的占位状态。
  let detailLinesLoading = $state(false);
  let attachmentPreviewOpen = $state(false);
  let attachmentPreviewLoading = $state(false);
  let attachmentPreviewError = $state("");
  let attachmentPreviewUrl = $state("");
  let attachmentPreviewName = $state("");
  let attachmentPreviewMime = $state("");
  let attachmentPreviewBlob: Blob | null = $state(null);
  let attachmentPreviewRequest = 0;
  let uploadingFiles = $state(false);
  let creatorName = $state("");
  let newProject = $state("");
  let newOwner = $state("");
  let showProjectForm = $state(false);
  let busy = $state(false);
  let message = $state("");
  let error = $state("");
  let reimbursementProject = $state("");
  let reimbursementPerson = $state("");
  let reimbursementType = $state<"" | "order" | "internal">("");
  let reimbursementStatus = $state("");
  let reimbursementFrom = $state("");
  let reimbursementTo = $state("");
  let historyProject = $state("");
  let historyPerson = $state("");
  let historyFrom = $state("");
  let historyTo = $state("");
  let historySearch = $state("");
  let historyPage = $state(1);
  const historyPageSize = 20;
  let search = $state("");
  let catalogSearch = $state("");
  let catalogKind = $state<"quote" | "cost">("quote");
  let catalogPage = $state(1);
  const catalogPageSize = 20;
  let catalogSourceId = $state("");
  let catalogCategory = $state("");
  let catalogImportPreview = $state<any>(null);
  let catalogImportFile = $state<File | null>(null);
  let catalogImportOwner = $state("");
  let catalogImportLibraryName = $state("");
  let catalogImportTargetId = $state("");
  let catalogSourceOpen = $state(false);
  let catalogSourceName = $state("");
  let catalogSourceLibraryName = $state("");
  let catalogSourceFile = $state<File | null>(null);
  let catalogSourceFileError = $state("");
  let reimbursementRejectOpen = $state(false);
  let reimbursementRejectReason = $state("");
  let reimbursementRejectIds = $state<string[]>([]);
  let confirmOpen = $state(false);
  let confirmTitle = $state("");
  let confirmMessage = $state("");
  let confirmAction = $state<null | (() => Promise<void>)>(null);
  let confirmResult: ((accepted: boolean) => void) | null = null;
  let notificationTimer: ReturnType<typeof setTimeout>;
  let filterCustomer = $state("");
  let filterProject = $state("");
  let filterOwner = $state("");
  let filterDesigner = $state("");
  let filterPlanner = $state("");
  let filterCreator = $state("");
  let filterPayment = $state("");
  let filterFrom = $state("");
  let filterTo = $state("");
  let orderSort = $state("date_desc");
  let orderPage = $state(1);
  const orderPageSize = 20;
  let showExport = $state(false);
  let exportMode = $state<"detail" | "settlement">("detail");
  let exportTitle = $state("");
  let exportContract = $state("");
  let exportPartyA = $state("");
  let exportPartyB = $state("");
  let exportFollowA = $state("");
  let exportFollowB = $state("");
  let exportContactPhone = $state("");
  let exportRemarkOrder = $state(false);
  let exportExpand = $state(true);
  let exportTotal = $state(true);
  let exportSign = $state(true);
  let showStandaloneReimbursement = $state(false);
  let showCompleteOrder = $state(false);
  let completeOrderTarget = $state<any>(null);
  let completeOrderFiles = $state<File[]>([]);
  let selectedReimbursementIds = $state<string[]>([]);
  let standaloneEmployee = $state("");
  let standaloneItem = $state("");
  let standaloneAmount = $state("");
  let standaloneDate = $state(data.today);
  let standaloneOrderId = $state("");
  let standaloneInvoice = $state("");
  let standaloneInvoiceFile = $state<File | null>(null);
  let standaloneNote = $state("");
  let selectedOrderIds = $state<string[]>([]);
  let bulkMode = $state(false);
  let bulkOrderIds = $state<string[]>([]);
  let bulkRunning = $state(false);
  let bulkProgress = $state(0);
  let bulkResult = $state<{ success: number; failed: Array<{ id: string; code: string; message: string }>; refreshError: string } | null>(null);
  let visibleOrderColumns = $state(["owner", "quote", "cost", "date", "payment", "status"]);
  const orderColumnOptions = [
    ["source", "订单来源"], ["designer", "设计师"],
    ["owner", "项目负责人"], ["quote", "报价"], ["cost", "成本"], ["creator", "录入人"],
    ["date", "下单日期"], ["delivery", "交货日期"], ["payment", "结款状态"], ["status", "状态"],
  ];
  let selectedColumns = $state([
    "code",
    "order_date",
    "customer_name",
    "project_name",
    "project_owner",
    "designer",
    "service_name",
    "quantity",
    "quote_amount",
    "cost_amount",
    "created_by",
  ]);
  const exportColumns = [
    ["code", "订单编号"],
    ["order_date", "订单日期"],
    ["customer_name", "客户"],
    ["project_name", "项目"],
    ["project_owner", "项目负责人"],
    ["order_source", "订单来源"],
    ["designer", "设计师"],
    ["delivery_date", "交货日期"],
    ["payment_status", "结款状态"],
    ["service_name", "订单内容"],
    ["quantity", "数量"],
    ["unit", "单位"],
    ["quote_amount", "总报价"],
    ["cost_amount", "总成本"],
    ["advance_amount", "报销金额"],
    ["profit", "预计毛利"],
    ["product_name", "产品名称"],
    ["product_specification", "制作要求"],
    ["product_remark", "行备注"],
    ["product_quantity", "产品数量"],
    ["product_unit", "产品单位"],
    ["product_unit_price", "产品单价"],
    ["product_subtotal", "产品小计"],
    ["created_by", "录入人"],
    ["status", "状态"],
    ["note", "备注"],
    ["reimbursement_status", "报销状态"],
  ];
  const loadXlsx = () => import("xlsx") as Promise<typeof XLSXType>;
  const money = (c: number) =>
    `¥${(c / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2 })}`;
  const formatFileSize = (size: number) =>
    size >= 1024 * 1024
      ? `${(size / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(Math.round(size / 1024), 1)} KB`;
  const attachmentUrl = (id: string) => `/api/attachments/${encodeURIComponent(id)}`;
  const reimbursementAttachmentUrl = (id: string) => `/api/reimbursement-attachments/${encodeURIComponent(id)}`;
  const filteredProjects = $derived(
    projects.filter((p) => !customerId || p.customer_id === customerId),
  );
  const activeCatalog = $derived(
    (catalogKind === "quote" ? catalogQuote : catalogCost) as Array<QuoteCatalog | CostCatalog>,
  );
  const visibleCatalog = $derived(
    activeCatalog.filter((item: any) =>
      (!catalogSourceId || item.source_id === catalogSourceId) &&
      (!catalogSearch ||
        `${item.name} ${item.category} ${item.source_owner || ""} ${item.customer_name || ""} ${item.supplier_name || ""} ${item.project_name || ""}`
          .toLowerCase()
          .includes(catalogSearch.toLowerCase())) &&
      (!catalogCategory || item.category === catalogCategory),
    ),
  );
  const catalogCategories = $derived(
    [...new Set(activeCatalog.map((item: any) => item.category).filter(Boolean))] as string[],
  );
  const catalogPageCount = $derived(Math.max(1, Math.ceil(visibleCatalog.length / catalogPageSize)));
  const pagedCatalog = $derived(
    visibleCatalog.slice((catalogPage - 1) * catalogPageSize, catalogPage * catalogPageSize),
  );
  $effect(() => {
    visibleCatalog.length;
    catalogSearch;
    catalogKind;
    catalogSourceId;
    catalogCategory;
    catalogPage = 1;
  });
  function setCatalogPage(page: number) {
    catalogPage = Math.min(Math.max(page, 1), catalogPageCount);
  }
  const selectedCustomer = $derived(
    customers.find((item) => item.id === customerId)?.name || "",
  );
  const selectedProject = $derived(
    projects.find((item) => item.id === projectId && item.name !== "非分配项目")?.name || "",
  );
  const filteredOrders = $derived(
    orders.filter(
      (o) =>
        (!search ||
          `${o.code}${o.customer_name}${o.project_name}${o.service_name}${o.order_source || ""}${o.designer || ""}${o.created_by || ""}${o.note || ""}${o.search_text || ""}${(o.products || []).map((item: any) => `${item.name || ""}${item.specification || ""}${item.remark || ""}`).join("")}${(o.costs || []).map((item: any) => item.name || "").join("")}`
            .toLowerCase()
            .includes(search.toLowerCase())) &&
        (!filterCustomer || o.customer_id === filterCustomer) &&
        (!filterProject || o.project_id === filterProject) &&
        (!filterOwner || o.project_owner === filterOwner) &&
        (!filterDesigner || o.designer === filterDesigner) &&
        (!filterPlanner || (o.planner || "") === filterPlanner) &&
        (!filterCreator || o.created_by === filterCreator) &&
        (!filterPayment || (o.payment_status || "未结款") === filterPayment) &&
        (!filterFrom || o.order_date >= filterFrom) &&
        (!filterTo || o.order_date <= filterTo),
    ).sort((a, b) => {
      if (orderSort === "date_asc") return a.order_date.localeCompare(b.order_date);
      if (orderSort === "quote_desc") return b.quote_amount - a.quote_amount;
      if (orderSort === "quote_asc") return a.quote_amount - b.quote_amount;
      if (orderSort === "delivery_asc") return (a.delivery_date || "9999-99-99").localeCompare(b.delivery_date || "9999-99-99");
      return b.order_date.localeCompare(a.order_date);
    }),
  );
  function resetOrderFilters() {
    search = ""; filterCustomer = ""; filterProject = ""; filterOwner = "";
    filterDesigner = ""; filterPlanner = ""; filterCreator = ""; filterPayment = ""; filterFrom = "";
    filterTo = ""; orderSort = "date_desc";
  }
  function onFilterCustomerChange() {
    if (
      filterProject &&
      !projects.some(
        (project) =>
          project.id === filterProject &&
          (!filterCustomer || project.customer_id === filterCustomer),
      )
    ) filterProject = "";
  }
  const orderPageCount = $derived(Math.max(1, Math.ceil(filteredOrders.length / orderPageSize)));
  const pagedOrders = $derived(
    filteredOrders.slice((orderPage - 1) * orderPageSize, orderPage * orderPageSize),
  );
  $effect(() => {
    filteredOrders.length;
    search;
    filterCustomer;
    filterProject;
    filterOwner;
    filterDesigner;
    filterPlanner;
    filterCreator;
    filterPayment;
    filterFrom;
    filterTo;
    orderSort;
    orderPage = 1;
  });
  function setOrderPage(page: number) {
    orderPage = Math.min(Math.max(page, 1), orderPageCount);
  }
  $effect(() => {
    search; filterCustomer; filterProject; filterOwner; filterDesigner;
    filterPlanner; filterCreator; filterPayment; filterFrom; filterTo; orderSort; view;
    bulkOrderIds = [];
    bulkResult = null;
  });
  const customerStats = $derived(
    customers.map((customer) => {
      const items = filteredOrders.filter((order) => order.customer_id === customer.id);
      return {
        ...customer,
        orderCount: items.length,
        quote: items.reduce((sum, item) => sum + item.quote_amount, 0),
        cost: items.reduce((sum, item) => sum + item.cost_amount, 0),
        advance: items.reduce((sum, item) => sum + (item.advances || []).reduce((subtotal, advance) => subtotal + Math.round(Number(advance.amount || 0) * 100), 0), 0),
      };
    }).filter((customer) => customer.orderCount > 0),
  );
  const allFilteredSelected = $derived(
    filteredOrders.length > 0 &&
      filteredOrders.every((order) => selectedOrderIds.includes(order.id)),
  );
  const totalQuote = $derived(
    filteredOrders.reduce((sum, item) => sum + item.quote_amount, 0),
  );
  const totalCost = $derived(
    filteredOrders.reduce((sum, item) => sum + item.cost_amount, 0),
  );
  const totalAdvance = $derived(
    filteredOrders.reduce((sum, item) => sum + (item.advances || []).reduce((subtotal, advance) => subtotal + Math.round(Number(advance.amount || 0) * 100), 0), 0),
  );
  const totalUnpaid = $derived(
    filteredOrders.filter((item) => (item.payment_status || "未结款") === "未结款").reduce((sum, item) => sum + item.quote_amount, 0),
  );
  const owners = $derived([
    ...new Set(orders.map((o) => o.project_owner).filter(Boolean)),
  ]);
  const designers = $derived([
    ...new Set(orders.map((o) => o.designer).filter(Boolean)),
  ]);
  const planners = $derived([
    ...new Set(orders.map((o) => o.planner).filter(Boolean)),
  ]);
  // 执行公司没有独立数据表：默认三项 + 历史订单中出现过的值 + 用户手动新增（本地持久化）。
  const executionCompanyOptions = $derived([
    ...new Set([
      ...executionCompanies.map((company) => company.name),
      ...orders.map((order: any) => String(order.execution_company || "").trim()).filter(Boolean),
    ]),
  ]);
  const completeOrderNeedsDesign = $derived(Boolean(completeOrderTarget) && data.identity.uid === completeOrderTarget?.designer_uid);
  const canReviewReimbursements = $derived(Boolean(data.canReviewReimbursements) || hasAnyRole(data.identity, reimbursementActionRoles));
  const canViewAllReimbursements = $derived(Boolean(data.canViewAllReimbursements) || hasAnyRole(data.identity, reimbursementViewAllRoles));
  function matchesReimbursementFilters(item: any) {
    return (
      (!reimbursementProject || item.project_id === reimbursementProject) &&
      (!reimbursementType || (reimbursementType === "order" ? !!item.order_id : !item.order_id)) &&
      reimbursementStatusMatches(item, reimbursementStatus) &&
      (!reimbursementFrom || item.advance_date >= reimbursementFrom) &&
      (!reimbursementTo || item.advance_date <= reimbursementTo)
    );
  }
  const reimbursementPeople = $derived([
    ...new Set(reviewReimbursements.map((item: any) => item.employee).filter(Boolean)),
  ]);
  // “我的报销”只包含本人记录；“报销审核”由服务端按角色裁剪。
  const myReimbursementRows = $derived(reimbursements.filter(matchesReimbursementFilters));
  const reviewReimbursementRows = $derived(reviewReimbursements.filter(matchesReimbursementFilters));
  const reimbursementSummaryRows = $derived(reviewReimbursementRows);
  const reimbursementStats = $derived({
    total: myReimbursementRows.length,
    pendingProof: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待上传证明").length,
    pendingProofAmount: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待上传证明").reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0),
    pendingReview: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待一级审核").length,
    pendingReviewAmount: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待一级审核").reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0),
    pendingPay: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待执行").length,
    paid: myReimbursementRows.filter((item: any) => item.reimbursement_status === "已执行").length,
    rejected: myReimbursementRows.filter((item: any) => item.reimbursement_status === "已打回").length,
    amount: myReimbursementRows.reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0),
    pendingPayAmount: myReimbursementRows.filter((item: any) => item.reimbursement_status === "待执行").reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0),
  });
  const reimbursementPaymentSummary = $derived(
    reimbursementSummaryRows
      .filter((item: any) => item.reimbursement_status === "待执行")
      .reduce((groups: Array<any>, item: any) => {
        const employee = item.employee || "未填写";
        const existing = groups.find((group) => group.employee === employee);
        if (existing) {
          existing.count += 1;
          existing.amount += Number(item.advance_amount || 0);
          existing.ids.push(item.id);
        } else {
          groups.push({ employee, count: 1, amount: Number(item.advance_amount || 0), ids: [item.id] });
        }
        return groups;
      }, [])
      .sort((a, b) => b.amount - a.amount),
  );
  const reimbursementVouchers = $derived(
    reviewReimbursements
      .filter((item: any) => item.voucher_no)
      .map((item: any) => ({ ...item, voucherNo: item.voucher_no })),
  );
  const selectedApprovableRows = $derived(
    reviewReimbursementRows.filter((item: any) => selectedReimbursementIds.includes(item.id) && item.can_act && item.next_status),
  );
  const selectedApprovableCount = $derived(selectedApprovableRows.length);
  const selectedApprovableTargets = $derived(
    [...new Set(selectedApprovableRows.map((item: any) => item.next_status).filter((value): value is string => Boolean(value)))],
  );
  const selectedRejectableCount = $derived(
    reviewReimbursementRows.filter((item: any) => selectedReimbursementIds.includes(item.id) && item.can_reject).length,
  );
  const creators = $derived([
    ...new Set(orders.map((o) => o.created_by).filter(Boolean)),
  ]);

  // ── 历史报销（已完成）────────────────────────────────────────────
  const historyRows = $derived(historyReimbursements.filter((item: any) =>
    (!historyProject || item.project_id === historyProject) &&
    (!historyPerson || item.employee === historyPerson) &&
    (!historyFrom || item.advance_date >= historyFrom) &&
    (!historyTo || item.advance_date <= historyTo) &&
    (!historySearch || `${item.code || ""}${item.customer_name || ""}${item.project_name || ""}${item.employee || ""}${item.advance_item || ""}${item.voucher_no || ""}${item.note || ""}`.toLowerCase().includes(historySearch.toLowerCase()))
  ));
  const historyStats = $derived({
    count: historyRows.length,
    amount: historyRows.reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0),
    archived: historyRows.filter((item: any) => item.voucher_archived_at).length,
    people: new Set(historyRows.map((item: any) => item.employee).filter(Boolean)).size,
  });
  const historyByPerson = $derived.by(() => {
    const groups = new Map<string, { employee: string; count: number; amount: number }>();
    for (const item of historyRows as any[]) {
      const employee = String(item.employee || "未填写");
      const group = groups.get(employee) || { employee, count: 0, amount: 0 };
      group.count += 1;
      group.amount += Number(item.advance_amount || 0);
      groups.set(employee, group);
    }
    return [...groups.values()].sort((a, b) => b.amount - a.amount || a.employee.localeCompare(b.employee, "zh-CN"));
  });
  const historyPeople = $derived([...new Set(historyReimbursements.map((item: any) => item.employee).filter(Boolean))]);
  const historyPageCount = $derived(Math.max(1, Math.ceil(historyRows.length / historyPageSize)));
  const pagedHistoryRows = $derived(historyRows.slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize));
  $effect(() => {
    historyRows.length;
    historyProject;
    historyPerson;
    historyFrom;
    historyTo;
    historySearch;
    historyPage = 1;
  });

  function notify(text: string, isError = false) {
    clearTimeout(notificationTimer);
    message = isError ? "" : text;
    error = isError ? text : "";
    notificationTimer = setTimeout(() => {
      message = "";
      error = "";
    }, 3500);
  }
  function askConfirm(title: string, text: string, action: () => Promise<void>) {
    cancelConfirm();
    confirmTitle = title;
    confirmMessage = text;
    confirmAction = action;
    confirmOpen = true;
  }
  function cancelConfirm() {
    confirmOpen = false;
    confirmAction = null;
    confirmResult?.(false);
    confirmResult = null;
  }
  function requestConfirm(title: string, text: string): Promise<boolean> {
    cancelConfirm();
    confirmTitle = title;
    confirmMessage = text;
    confirmOpen = true;
    return new Promise((resolve) => { confirmResult = resolve; });
  }
  async function runConfirm() {
    const action = confirmAction;
    confirmOpen = false;
    confirmAction = null;
    confirmResult?.(true);
    confirmResult = null;
    if (action) await action();
  }
  onMount(() => {
    isEmbedded = window.top !== window.self;
    onArtifactGateway = isArtifactGatewayHost();
    if (data.visitor.status === "guest" && !isEmbedded && onArtifactGateway) {
      const handshakeKey = "oa-artifact-auth-handshake";
      try {
        if (!sessionStorage.getItem(handshakeKey)) {
          sessionStorage.setItem(handshakeKey, "started");
          window.location.assign("/_auth/start");
          return;
        }
      } catch {
        // Embedded browsers may deny storage; keep the workbench interactive.
      }
    }

    // 填写人优先使用员工档案里设置的姓名（display_name），无档案时才回退到 Catsco 登录用户名。
    const identityName = data.identity?.displayName || data.identity?.username || (data.visitor.status === "authenticated" ? data.visitor.username : "");
    creatorName = identityName;
    createdBy = identityName;
    // 工作权限由服务端核验的身份决定，不再由浏览器工作模式或用户手动切换。
    workMode = data.canReviewReimbursements || hasAnyRole(data.identity, reimbursementActionRoles) ? "finance" : "entry";
    let restoringHistory = false;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (attachmentPreviewOpen) {
        closeAttachmentPreview();
        return;
      }
      showExport = false;
      showStandaloneReimbursement = false;
      showCompleteOrder = false;
      showProjectForm = false;
      catalogSourceOpen = false;
      reimbursementRejectOpen = false;
      confirmOpen = false;
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (view !== "entry" || !orderFormDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    // 审核人可能长时间停留在审核页面，其他员工此时提交的报销需要在切回窗口时刷新出来。
    const refreshActiveReimbursements = async () => {
      if (!["reimbursements", "review", "history"].includes(view)) return;
      try { await refreshReimbursements(); } catch { /* 保留当前列表，等待下次刷新 */ }
    };
    const popstate = async () => {
      if (restoringHistory) {
        restoringHistory = false;
        return;
      }
      if (view === "entry" && orderFormDirty) {
        const accepted = await requestConfirm("离开订单录入", "订单尚未保存，确定离开当前页面吗？");
        if (!accepted) {
          restoringHistory = true;
          window.history.go(1);
          return;
        }
      }
      syncViewFromPath();
      if (["reimbursements", "review", "history"].includes(view)) {
        try { await refreshReimbursements(); }
        catch (reason) { notify(reason instanceof Error ? reason.message : "报销数据刷新失败", true); }
      }
    };
    window.addEventListener("keydown", escape);
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("popstate", popstate);
    window.addEventListener("focus", refreshActiveReimbursements);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("popstate", popstate);
      window.removeEventListener("focus", refreshActiveReimbursements);
      releaseAttachmentPreviewUrl();
      clearTimeout(notificationTimer);
      cancelConfirm();
    };
  });
  function releaseAttachmentPreviewUrl() {
    if (attachmentPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(attachmentPreviewUrl);
    attachmentPreviewUrl = "";
    attachmentPreviewBlob = null;
  }
  function closeAttachmentPreview() {
    attachmentPreviewRequest++;
    releaseAttachmentPreviewUrl();
    attachmentPreviewOpen = false;
    attachmentPreviewLoading = false;
    attachmentPreviewError = "";
    attachmentPreviewName = "";
    attachmentPreviewMime = "";
  }
  async function openAttachmentPreview(url: string, name = "附件", mime = "") {
    const requestId = ++attachmentPreviewRequest;
    releaseAttachmentPreviewUrl();
    attachmentPreviewOpen = true;
    attachmentPreviewLoading = true;
    attachmentPreviewError = "";
    attachmentPreviewName = name || "附件";
    attachmentPreviewMime = mime;
    try {
      const response = await apiFetch(url);
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || `附件加载失败（HTTP ${response.status}）`);
      }
      const blob = await response.blob();
      if (requestId !== attachmentPreviewRequest) return;
      attachmentPreviewMime = response.headers.get("content-type")?.split(";")[0] || blob.type || mime || "application/octet-stream";
      attachmentPreviewBlob = blob;
      attachmentPreviewUrl = URL.createObjectURL(blob);
    } catch (reason) {
      if (requestId !== attachmentPreviewRequest) return;
      attachmentPreviewError = reason instanceof Error ? reason.message : "附件加载失败";
    } finally {
      if (requestId === attachmentPreviewRequest) attachmentPreviewLoading = false;
    }
  }
  function openLocalAttachmentPreview(file: File) {
    attachmentPreviewRequest++;
    releaseAttachmentPreviewUrl();
    attachmentPreviewOpen = true;
    attachmentPreviewLoading = false;
    attachmentPreviewError = "";
    attachmentPreviewName = file.name || "附件";
    attachmentPreviewMime = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
    attachmentPreviewBlob = file;
    attachmentPreviewUrl = URL.createObjectURL(file);
  }
  async function setWorkMode(mode: "view" | "entry" | "finance") {
    if (mode !== workMode && view === "entry" && orderFormDirty) {
      if (!await requestConfirm("切换工作模式", "订单尚未保存，确定切换工作模式吗？")) return false;
      orderFormDirty = false;
    }
    workMode = mode;

    resetReimbursementFilters();
    if (mode !== "entry" && view === "entry") navigate("/orders");
    notify(`已切换到${mode === "finance" ? "财务" : mode === "entry" ? "填写" : "查看"}模式`);
    return true;
  }
  function onCustomerChange() {
    projectId = "";
  }
  async function navigate(path: string) {
    if (bulkRunning) return;
    if (view === "entry" && orderFormDirty && !await requestConfirm("离开订单录入", "订单尚未保存，确定离开当前页面吗？")) return;
    orderFormDirty = false;
    if (currentAppPath() !== path) pushState(appPath(path), {});
    syncViewFromPath();
    // 报销由其他员工提交、由审核人处理，进入报销相关页面时必须重新拉取，
    // 否则单页应用会一直显示初次加载时的旧审核队列。
    if (["/reimbursements", "/reimbursements/review", "/reimbursements/history"].includes(path)) {
      try { await refreshReimbursements(); }
      catch (reason) { notify(reason instanceof Error ? reason.message : "报销数据刷新失败", true); }
    }
  }
  function syncViewFromPath() {
    const path = currentAppPath();
    const editMatch = path.match(/^\/orders\/([^/]+)\/edit$/);
    const detailMatch = path.match(/^\/orders\/([^/]+)$/);
    if (path === "/orders/new") {
      if (desk.canWrite) startNewOrder();
      else navigate("/orders");
      return;
    }
    if (editMatch && desk.canWrite) {
      const order = orders.find((item) => item.id === decodeURIComponent(editMatch[1]));
      if (order) editOrder(order, false);
      return;
    }
    if (detailMatch) {
      const order = orders.find((item) => item.id === decodeURIComponent(detailMatch[1]));
      if (order) openDetail(order, false);
      return;
    }
    detailOrder = null;
    editingOrderId = "";
    orderFormDirty = false;
    const previousView = view;
    if (path === "/reimbursements") view = "reimbursements";
    else if (path === "/reimbursements/review") view = "review";
    else if (path === "/reimbursements/history") view = "history";
    else if (path === "/catalog") view = "catalog";
    else if (path === "/employees") view = "employees";
    else view = "overview";
    if (view !== previousView && (view === "reimbursements" || view === "review")) resetReimbursementFilters();
  }
  /** 按需加载报价库/成本库：并发请求合并成一次，页面切换不会重复拉取。 */
  async function ensureCatalog() {
    if (!hasAnyRole(data.identity, catalogViewRoles)) return;
    if (catalogLoaded || catalogRequest) return catalogRequest || undefined;
    catalogLoading = true;
    catalogRequest = (async () => {
      try {
        const [items, sources] = await Promise.all([
          api.get<{ data: { quote: QuoteCatalog[]; cost: CostCatalog[] } }>("/api/catalog"),
          api.get<{ data: Array<Record<string, any>> }>("/api/catalog/sources"),
        ]);
        catalogQuote = items.data.quote;
        catalogCost = items.data.cost;
        catalogSources = sources.data;
        catalogLoaded = true;
      } catch (reason) {
        notify(reason instanceof Error ? reason.message : "报价库加载失败", true);
      } finally {
        catalogLoading = false;
        catalogRequest = null;
      }
    })();
    return catalogRequest;
  }
  // 报价库只在报价库页面和订单录入（报价/成本联想）用到，其他页面不背这份数据。
  $effect(() => {
    if (view === "catalog" || view === "entry") void ensureCatalog();
  });
  async function refresh() {
    // 报价库只在报价库页面会被修改；订单保存等其他刷新不再顺带重取近万条资料。
    const withCatalog = catalogLoaded && view === "catalog";
    const [o, c, p, k, r, review, history] = await Promise.all([
      api.get<{ data: Order[] }>("/api/orders"),
      api.get<{ data: Customer[] }>("/api/customers"),
      api.get<{ data: Project[] }>("/api/projects"),
      withCatalog
        ? api.get<{ data: { quote: QuoteCatalog[]; cost: CostCatalog[] } }>("/api/catalog")
        : Promise.resolve(null),
      api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=mine"),
      canReviewReimbursements
        ? api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=review")
        : Promise.resolve({ data: [] as Reimbursement[] }),
      canViewAllReimbursements
        ? api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=history")
        : Promise.resolve({ data: [] as Reimbursement[] }),
    ]);
    orders = o.data;
    customers = c.data;
    projects = p.data;
    if (k) {
      catalogQuote = k.data.quote;
      catalogCost = k.data.cost;
      const sources = await api.get<{ data: Array<Record<string, any>> }>("/api/catalog/sources");
      catalogSources = sources.data;
    }
    reimbursements = r.data;
    reviewReimbursements = review.data;
    historyReimbursements = history.data;
    reimbursementRefreshVersion += 1;
  }
  /** 保存订单/上传附件后只有订单列表会变，单独重取，避免再次拉取整个报价库。 */
  async function refreshOrders() {
    const result = await api.get<{ data: Order[] }>("/api/orders");
    orders = result.data;
  }
  /** 进入报销页面时只重取报销队列，确保能及时看到其他员工新提交或状态变化的记录。 */
  async function refreshReimbursements() {
    const [r, review, history] = await Promise.all([
      api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=mine"),
      canReviewReimbursements
        ? api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=review")
        : Promise.resolve({ data: [] as Reimbursement[] }),
      canViewAllReimbursements
        ? api.get<{ data: Reimbursement[] }>("/api/reimbursements?scope=history")
        : Promise.resolve({ data: [] as Reimbursement[] }),
    ]);
    reimbursements = r.data;
    reviewReimbursements = review.data;
    historyReimbursements = history.data;
    reimbursementRefreshVersion += 1;
  }
  function openStandaloneReimbursement() {
    standaloneEmployee = creatorName;
    standaloneItem = "";
    standaloneAmount = "";
    standaloneDate = data.today;
    standaloneOrderId = "";
    standaloneInvoice = "";
    standaloneInvoiceFile = null;
    standaloneNote = "";
    showStandaloneReimbursement = true;
  }
  async function submitStandaloneReimbursement() {
    if (!standaloneEmployee.trim() || !standaloneItem.trim() || !(Number(standaloneAmount) > 0)) {
      notify("请填写报销人、报销物品和大于 0 的金额", true);
      return;
    }
    busy = true;
    let createdId = "";
    try {
      const result = await api.post<{ data: { id: string } }>("/api/reimbursements", { employee: standaloneEmployee, item: standaloneItem, amount: standaloneAmount, advance_date: standaloneDate, order_id: standaloneOrderId, invoice: standaloneInvoice, note: standaloneNote });
      createdId = result.data.id;
      if (standaloneInvoiceFile) {
        const form = new FormData();
        form.append("file", standaloneInvoiceFile);
        const response = await apiFetch(`/api/reimbursements/${encodeURIComponent(result.data.id)}/attachments`, { method: "POST", body: form });
        if (!response.ok) throw new Error((await response.json()).message || "发票上传失败");
      }
      await refresh();
      showStandaloneReimbursement = false;
      notify("报销记录已保存，等待审核");
    } catch (e) {
      if (createdId) await api.delete(`/api/reimbursements/${encodeURIComponent(createdId)}`).catch(() => undefined);
      notify(e instanceof Error ? e.message : "报销保存失败", true);
    } finally { busy = false; }
  }
  function onStandaloneInvoiceChange(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpe?g|gif|webp)$/i.test(file.type) && file.type !== "application/pdf") { notify("发票仅支持图片或 PDF 文件", true); return; }
    if (file.size > 10 * 1024 * 1024) { notify("发票文件不能超过 10MB", true); return; }
    standaloneInvoice = file.name;
    standaloneInvoiceFile = file;
  }
  function reimbursementStatusMatches(item: any, statusFilter: string, defaultPending = false) {
    if (statusFilter === "未报销") return item.reimbursement_status !== "已执行";
    if (statusFilter) return item.reimbursement_status === statusFilter;
    return true;
  }
  function reimbursementRows() {
    const rows = view === "review" ? reviewReimbursementRows : myReimbursementRows;
    const filtered = rows.filter((item: any) => !reimbursementPerson || item.employee === reimbursementPerson);
    if (view === "review") return filtered;
    // 待上传证明和已打回需要员工处理，优先展示在“我的报销”列表前面。
    const priority = (status: string) => status === "待上传证明" ? 0 : status === "已打回" ? 1 : 2;
    return [...filtered].sort((a: any, b: any) => priority(a.reimbursement_status) - priority(b.reimbursement_status));
  }
  function reimbursementExportRows() {
    return reimbursementRows();
  }
  function resetReimbursementFilters() {
    reimbursementProject = "";
    reimbursementPerson = "";
    reimbursementType = "";
    reimbursementStatus = "";
    reimbursementFrom = "";
    reimbursementTo = "";
    selectedReimbursementIds = [];
  }
  function resetHistoryFilters() {
    historyProject = "";
    historyPerson = "";
    historyFrom = "";
    historyTo = "";
    historySearch = "";
    historyPage = 1;
  }
  function setHistoryPage(page: number) {
    historyPage = Math.min(Math.max(page, 1), historyPageCount);
  }
  function exportHistory() {
    const rows = historyRows;
    if (!rows.length) { notify("当前筛选没有可导出的历史报销", true); return; }
    const params = new URLSearchParams({ mode: "detail", status: "已执行" });
    params.set("ids", rows.map((item: any) => item.id).join(","));
    if (historyProject) params.set("project", historyProject);
    if (historyPerson) params.set("person", historyPerson);
    if (historyFrom) params.set("from", historyFrom);
    if (historyTo) params.set("to", historyTo);
    params.set("actor", creatorName || "财务人员");
    window.location.href = appPath(`/api/reimbursements/export?${params}`);
    notify(`正在导出 ${rows.length} 条历史报销`);
  }
  async function batchUpdateReimbursements(ids: string[], status: string, rejectReason = "") {
    const response = await apiFetch("/api/reimbursements/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, status, reject_reason: rejectReason, actor: creatorName || "财务人员" }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error?.message || body.detail || body.message || "批量更新失败");
    }
    return (await response.json()).data as Array<any>;
  }
  function batchAdvanceReimbursements() {
    const targets = reimbursementRows().filter((item: any) => selectedReimbursementIds.includes(item.id) && item.can_act && item.next_status);
    if (!targets.length) { notify("请选择待处理记录", true); return; }
    const groups = new Map<string, Array<any>>();
    for (const item of targets) {
      const target = item.next_status as string;
      groups.set(target, [...(groups.get(target) || []), item]);
    }
    const run = async () => {
      busy = true;
      try {
        for (const [target, items] of groups) await batchUpdateReimbursements(items.map((item) => item.id), target);
        selectedReimbursementIds = selectedReimbursementIds.filter((id) => !targets.some((item) => item.id === id));
        await refresh();
        notify(`已处理 ${targets.length} 条报销`);
      } catch (e) { notify(e instanceof Error ? e.message : "批量处理失败", true); }
      finally { busy = false; }
    };
    const paymentItems = groups.get("已执行") || [];
    if (paymentItems.length) {
      const total = paymentItems.reduce((sum: number, item: any) => sum + Number(item.advance_amount || 0), 0);
      askConfirm("确认批量报销", `确认将 ${paymentItems.length} 笔、合计 ${money(total)} 标记为已报销？此状态不能直接撤回。`, run);
      return;
    }
    void run();
  }
  async function exportReimbursements() {
    const rows = reimbursementExportRows();
    if (!rows.length) { notify("当前筛选没有可导出的报销记录", true); return; }
    const params = new URLSearchParams({ mode: "detail" });
    if (reimbursementProject) params.set("project", reimbursementProject);
    if (reimbursementPerson) params.set("person", reimbursementPerson);
    if (reimbursementType) params.set("type", reimbursementType);
    if (reimbursementStatus) params.set("status", reimbursementStatus);
    if (reimbursementFrom) params.set("from", reimbursementFrom);
    if (reimbursementTo) params.set("to", reimbursementTo);
    params.set("actor", creatorName || "财务人员");
    window.location.href = appPath(`/api/reimbursements/export?${params}`);
    notify(`正在导出 ${rows.length} 条报销记录`);
  }
  function batchMarkReimbursed() {
    const targets = reviewReimbursements.filter((item: any) => selectedReimbursementIds.includes(item.id) && item.reimbursement_status === "待执行");
    if (!targets.length) { notify("请选择待打款记录", true); return; }
    const total = targets.reduce((sum, item: any) => sum + Number(item.advance_amount || 0), 0);
    askConfirm("确认批量打款", `确认将 ${targets.length} 笔、合计 ${money(total)} 标记为已报销？此状态不能直接撤回。`, async () => {
      busy = true;
      try {
        await batchUpdateReimbursements(targets.map((item) => item.id), "已执行");
        selectedReimbursementIds = selectedReimbursementIds.filter((id) => !targets.some((item) => item.id === id));
        await refresh();
        notify(`已标记 ${targets.length} 条报销记录为已报销`);
      } catch (e) { notify(e instanceof Error ? e.message : "批量处理失败", true); }
      finally { busy = false; }
    });
  }
  async function exportPaymentSummary() {
    const rows = reimbursementSummaryRows.filter((item: any) => item.reimbursement_status === "待执行");
    if (!rows.length) { notify("当前筛选暂无待付款记录", true); return; }
    const params = new URLSearchParams({ mode: "payment", actor: creatorName || "财务人员" });
    if (reimbursementProject) params.set("project", reimbursementProject);
    if (reimbursementType) params.set("type", reimbursementType);
    if (reimbursementFrom) params.set("from", reimbursementFrom);
    if (reimbursementTo) params.set("to", reimbursementTo);
    window.location.href = appPath(`/api/reimbursements/export?${params}`);
    notify(`正在导出 ${rows.length} 条待付款记录`);
  }
  function selectEmployeePayments(employee: string) {
    const targets = reimbursementSummaryRows
      .filter((item: any) => item.employee === employee && item.reimbursement_status === "待执行")
      .map((item: any) => item.id);
    const allSelected = targets.length > 0 && targets.every((id: string) => selectedReimbursementIds.includes(id));
    selectedReimbursementIds = allSelected
      ? selectedReimbursementIds.filter((id) => !targets.includes(id))
      : [...new Set([...selectedReimbursementIds, ...targets])];
  }
  function markEmployeeReimbursed(employee: string) {
    const targets = reimbursementSummaryRows.filter((item: any) => item.employee === employee && item.reimbursement_status === "待执行");
    if (!targets.length) { notify("该员工暂无待付款报销", true); return; }
    const total = targets.reduce((sum, item: any) => sum + Number(item.advance_amount || 0), 0);
    askConfirm("确认已打款", `确认已向 ${employee} 支付 ${targets.length} 笔、合计 ${money(total)}？此状态不能直接撤回。`, async () => {
      busy = true;
      try {
        await batchUpdateReimbursements(targets.map((item) => item.id), "已执行");
        selectedReimbursementIds = selectedReimbursementIds.filter((id) => !targets.some((item) => item.id === id));
        await refresh();
        notify(`${employee} 已确认打款`);
      } catch (e) { notify(e instanceof Error ? e.message : "确认打款失败", true); }
      finally { busy = false; }
    });
  }
  async function archiveReimbursementVoucher(item: any) {
    busy = true;
    try {
      const response = await apiFetch(`/api/reimbursements/${encodeURIComponent(item.id)}/archive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actor: creatorName || "财务人员" }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message || payload.message || "归档失败");
      await refresh();
      notify("报销单据已归档");
    } catch (e) { notify(e instanceof Error ? e.message : "归档失败", true); }
    finally { busy = false; }
  }
  async function generateReimbursementVoucher(item: any) {
    busy = true;
    try {
      const response = await apiFetch(`/api/reimbursements/${encodeURIComponent(item.id)}/voucher`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || body.message || "生成单据失败");
      }
      await refresh();
      notify("报销单据已生成");
    } catch (e) { notify(e instanceof Error ? e.message : "生成单据失败", true); }
    finally { busy = false; }
  }
  function rejectReimbursement(item: any) {
    reimbursementRejectIds = [item.id];
    reimbursementRejectReason = item.reject_reason || "";
    reimbursementRejectOpen = true;
  }
  function batchRejectReimbursements() {
    const targets = reimbursementRows().filter((item: any) => selectedReimbursementIds.includes(item.id) && item.can_reject);
    if (!targets.length) { notify("请选择可打回的记录", true); return; }
    reimbursementRejectIds = targets.map((item: any) => item.id);
    reimbursementRejectReason = "附件不清晰，请重新上传";
    reimbursementRejectOpen = true;
  }
  async function confirmRejectReimbursements() {
    const reason = reimbursementRejectReason.trim();
    if (!reason) { notify("请填写员工可见的打回原因", true); return; }
    const ids = [...reimbursementRejectIds];
    busy = true;
    try {
      await batchUpdateReimbursements(ids, "已打回", reason);
      selectedReimbursementIds = selectedReimbursementIds.filter((id) => !ids.includes(id));
      reimbursementRejectOpen = false;
      reimbursementRejectIds = [];
      await refresh();
      notify(ids.length > 1 ? `已打回 ${ids.length} 条报销` : "报销已打回，员工可查看原因并重新上传发票");
    } catch (e) { notify(e instanceof Error ? e.message : "打回失败", true); }
    finally { busy = false; }
  }
  async function reuploadReimbursement(item: any) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/gif,image/webp,application/pdf,.pdf";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) { notify("发票文件不能超过 10MB", true); return; }
      busy = true;
      try {
        const form = new FormData(); form.append("file", file, file.name);
        const response = await apiFetch(`/api/reimbursements/${encodeURIComponent(item.id)}/attachments`, { method: "POST", body: form });
        if (!response.ok) throw new Error((await response.json()).message || "发票上传失败");
        await refresh();
        notify("发票已重新上传，等待一级审核");
      } catch (e) { notify(e instanceof Error ? e.message : "发票上传失败", true); }
      finally { busy = false; }
    };
    input.click();
  }
  function toggleReimbursement(id: string) {
    selectedReimbursementIds = selectedReimbursementIds.includes(id) ? selectedReimbursementIds.filter((item) => item !== id) : [...selectedReimbursementIds, id];
  }
  function deleteReimbursement(item: any) {
    askConfirm("删除报销", `确认删除报销“${item.advance_item || item.item}”？此操作不可恢复。`, async () => {
      busy = true;
      try {
        await api.delete(`/api/reimbursements/${encodeURIComponent(item.id)}`);
        selectedReimbursementIds = selectedReimbursementIds.filter((id) => id !== item.id);
        await refresh();
        notify("报销记录已删除");
      } catch (e) { notify(e instanceof Error ? e.message : "报销删除失败", true); }
      finally { busy = false; }
    });
  }
  async function updateReimbursementStatus(item: Reimbursement, status: string) {
    busy = true;
    try {
      const response = await apiFetch(`/api/reimbursements/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status, actor: "财务人员" }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || payload.message || "状态更新失败");
      }
      await refresh();
      notify(`报销状态已更新：${status}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "状态更新失败", true);
    } finally {
      busy = false;
    }
  }
  function markReimbursement(item: Reimbursement, status: string) {
    if (status !== "已执行") {
      void updateReimbursementStatus(item, status);
      return;
    }
    askConfirm("确认已打款", `确认将“${(item as any).advance_item || item.service_name}”的 ${money(Number((item as any).advance_amount || 0))} 标记为已报销？`, () => updateReimbursementStatus(item, status));
  }
  function onNoteFilesChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files || []);
    const isAllowed = (file: File) =>
      /^image\/(png|jpe?g|gif|webp)$/i.test(file.type) ||
      file.type === "application/pdf";
    const rejected = files.filter((file) => !isAllowed(file));
    const accepted = files.filter(isAllowed);
    const oversized = accepted.filter((file) => file.size > 10 * 1024 * 1024);
    const allowed = accepted.filter((file) => file.size <= 10 * 1024 * 1024);
    const room = Math.max(10 - noteFiles.length, 0);
    const kept = allowed.slice(0, room);
    const overflow = allowed.length - kept.length;
    noteFiles = [...noteFiles, ...kept];
    if (kept.length) orderFormDirty = true;
    input.value = "";
    const messages: string[] = [];
    if (rejected.length)
      messages.push(`${rejected.length} 个文件不是图片或 PDF，已忽略`);
    if (oversized.length)
      messages.push(`${oversized.length} 个文件超过 10MB，已忽略`);
    if (overflow > 0) messages.push("最多选择 10 个附件");
    if (messages.length) notify(messages.join("；"), true);
  }
  function removeNoteFile(index: number) {
    noteFiles = noteFiles.filter((_, i) => i !== index);
    orderFormDirty = true;
  }
  async function uploadAttachments(orderId: string) {
    if (!noteFiles.length) return;
    uploadingFiles = true;
    const failures: string[] = [];
    try {
      for (const file of [...noteFiles]) {
        try {
          await postOrderAttachment(orderId, file);
          noteFiles = noteFiles.filter((item) => item !== file);
        } catch (reason) {
          failures.push(`${file.name}：${reason instanceof Error ? reason.message : "上传失败"}`);
        }
      }
      if (failures.length) throw new Error(`订单已保存，但以下附件上传失败：${failures.join("；")}`);
    } finally {
      uploadingFiles = false;
    }
  }
  async function postOrderAttachment(orderId: string, file: File) {
    const form = new FormData();
    form.append("file", file, file.name);
    const response = await apiFetch(
      `/api/orders/${encodeURIComponent(orderId)}/attachments`,
      { method: "POST", body: form },
    );
    if (!response.ok) {
      const text = await response.text();
      let detail = `附件上传失败（HTTP ${response.status}）`;
      try {
        const payload = JSON.parse(text);
        detail = payload?.error?.message || payload?.detail || payload?.message || detail;
      } catch {
        /* 非 JSON 错误响应 */
      }
      throw new Error(detail);
    }
  }
  async function loadDetailAttachments(orderId: string) {
    detailAttachmentsLoading = true;
    try {
      const result = await api.get<{
        data: Array<Record<string, any>>;
      }>(`/api/orders/${encodeURIComponent(orderId)}/attachments`);
      detailAttachments = result.data;
      return result.data;
    } catch {
      detailAttachments = [];
      return [];
    } finally {
      detailAttachmentsLoading = false;
    }
  }
  function extraCostAmount(extra: any): number {
    const value = Number(extra?.amount);
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  // 额外成本只作为订单行内的机动补充，不匹配资料库，提交时转换成服务端成本行结构。
  function normalizedExtraCosts(product: any) {
    return (Array.isArray(product?.extra_costs) ? product.extra_costs : [])
      .filter((extra: any) => String(extra?.name || '').trim() || String(extra?.vendor || '').trim() || extraCostAmount(extra) > 0)
      .map((extra: any) => ({
        line_id: extra.line_id,
        included_in_advance: extra.included_in_advance === true,
        name: String(extra.name || '').trim() || String(product?.name || '').trim(),
        vendor: String(extra.vendor || '').trim(),
        unit: '项',
        quantity: 1,
        unit_price: extraCostAmount(extra).toFixed(2)
      }));
  }
  async function submitOrder(event: SubmitEvent) {
    event.preventDefault();
    const hasName = (value: string) => String(value || '').trim().length > 0;
    const incompleteIndex = products.findIndex((item) => !hasName(item.name) && hasProductDetails(item));
    if (incompleteIndex >= 0) {
      notify(`第 ${incompleteIndex + 1} 项已填写明细，请补充产品名称`, true);
      (event.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(`[data-product-name="${incompleteIndex}"]`)?.focus();
      return;
    }
    for (const [index, product] of products.entries()) {
      const incompleteExtra = (product.extra_costs || []).findIndex((extra: any) =>
        (String(extra.name || '').trim() || String(extra.vendor || '').trim()) && String(extra.amount ?? '').trim() === '');
      if (incompleteExtra < 0) continue;
      notify(`请填写第 ${index + 1} 项的第 ${incompleteExtra + 1} 笔额外成本金额`, true);
      (event.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>(`[data-extra-amount="${index}:${incompleteExtra}"]`)?.focus();
      return;
    }
    const advanceIndex = products.findIndex((item) => item.advance && !(orderAdvanceAmount(item) > 0));
    if (advanceIndex >= 0) {
      const extrasOnly = products[advanceIndex].advance_scope === 'extras';
      notify(`第 ${advanceIndex + 1} 项${extrasOnly ? '请选择有金额的额外成本' : '已开启个人垫付，请填写成本'}`, true);
      const form = event.currentTarget as HTMLFormElement;
      const field = extrasOnly
        ? form.querySelector(`[data-extra-advance="${advanceIndex}"]:not(:disabled), [data-add-extra="${advanceIndex}"]`)
        : form.querySelector(`[data-product-cost="${advanceIndex}"]`);
      (field as HTMLElement | null)?.focus();
      return;
    }
    // 成本和产品明细是订单的最小可保存单位；勾选个人垫付的行由服务端在保存时自动生成报销。
    const validProducts = products
      .filter((item) => hasName(item.name))
      .map(({ advance_reimbursement: _advance, ...item }: Record<string, any>): Record<string, any> => ({ ...item, extra_costs: normalizedExtraCosts(item) }));
    // 主成本随产品明细自动匹配；额外成本保存在产品行内，由服务端一并计入订单总成本。
    const validCosts = validProducts
      .filter((item) => Number(item.cost_unit) > 0 || String(item.vendor || '').trim())
      .map((item) => ({
        name: item.name,
        vendor: String(item.vendor || "").trim(),
        unit: item.unit || "项",
        quantity: item.quantity,
        unit_price: item.cost_unit,
        subtotal: orderLineAmount(item.quantity, item.cost_unit).toFixed(2),
        catalog_id: item.cost_catalog_id,
        product_line_id: item.line_id,
      }));
    if (!validProducts.length) {
      notify("请至少添加一项产品", true);
      return;
    }
    const hasAdvance = validProducts.some((item) => item.advance);
    const wasEditing = Boolean(editingOrderId);
    busy = true;
    try {
      const payload = { customer_id: customerId, project_id: projectId, order_date: orderDate, delivery_date: deliveryDate, order_source: orderSource, designer, designer_uid: designerUid, planner, planner_uid: plannerUid, execution_company: executionCompany, payment_status: paymentStatus, status, created_by: createdBy.trim() || creatorName || "未填写", note, products: validProducts, costs: validCosts, idempotency_key: editingOrderId ? "" : (submissionKey ||= crypto.randomUUID()) };
      const result = editingOrderId
        ? await api.patch<{ data: Order }>(`/api/orders/${editingOrderId}`, payload)
        : await api.post<{ data: Order }>("/api/orders", payload);
      await refresh();
      // 没有附件时不再重复整轮刷新（原先会第二次并发拉取 7 个接口，含 4MB+ 的报价库）。
      // 有附件时附件只影响该订单，重取订单列表即可。
      if (noteFiles.length) {
        try {
          await uploadAttachments(result.data.id);
        } finally {
          await refreshOrders();
        }
      }
      replaceState(appPath("/orders"), {});
      notify(wasEditing
        ? hasAdvance ? "订单已更新，个人垫付已同步到报销流程" : "订单已更新"
        : hasAdvance ? "订单已保存，个人垫付已进入报销流程" : "订单已保存");
      view = "overview";
      editingOrderId = "";
      submissionKey = crypto.randomUUID();
      detailOrder = null;
      products = [];
      note = "";
      noteFiles = [];
      createdBy = creatorName;
      deliveryDate = "";
      orderSource = "";
      designer = "";
      designerUid = null;
      planner = "";
      plannerUid = null;
      executionCompany = "";
      paymentStatus = "未结款";
      orderFormDirty = false;
    } catch (e) {
      notify(e instanceof Error ? e.message : "订单保存失败", true);
    } finally {
      busy = false;
    }
  }
  /** 删除项目：项目下已有订单、或为系统「非分配项目」时由服务端拒绝。 */
  function deleteProject(project: any) {
    if (!project?.id) return;
    askConfirm("删除项目", `确认删除项目「${project.name}」？项目下已有订单时不能删除，删除后不可恢复。`, async () => {
      busy = true;
      try {
        await api.delete("/api/projects", { id: project.id });
        if (projectId === project.id) projectId = "";
        await refresh();
        notify("项目已删除");
      } catch (e) {
        notify(e instanceof Error ? e.message : "项目删除失败", true);
      } finally { busy = false; }
    });
  }
  /** 报价库/成本库单条资料：软删除，不影响已保存订单里的历史报价与成本。 */
  function deleteCatalogItem(kind: string, item: any) {
    if (!item?.id) return;
    askConfirm("删除资料", `确认删除「${item.name}」？删除后该条资料不再出现在${kind === "cost" ? "成本库" : "报价库"}中，已保存的订单不受影响。`, async () => {
      busy = true;
      try {
        await api.delete("/api/catalog", { kind: kind === "cost" ? "cost" : "quote", id: item.id });
        await refresh();
        notify("资料已删除");
      } catch (e) {
        notify(e instanceof Error ? e.message : "资料删除失败", true);
      } finally { busy = false; }
    });
  }
  /** 删除整个资料库来源：来源与其下所有条目一起失效。 */
  function deleteCatalogSource(source: any) {
    if (!source?.id) return;
    const count = Number(source.item_count || 0);
    const title = source.kind === "quote" ? "删除报价库" : "删除成本库";
    const name = source.library_name || source.owner_name;
    askConfirm(title, `确认删除「${name}」？该库下 ${count} 条资料会一起移除，已保存的订单不受影响。`, async () => {
      busy = true;
      try {
        await api.delete("/api/catalog/sources", { id: source.id });
        await refresh();
        notify("资料库已删除");
      } catch (e) {
        notify(e instanceof Error ? e.message : "资料库删除失败", true);
      } finally { busy = false; }
    });
  }
  /** 删除单个订单附件：订单管理角色，或该订单的录入人/设计师/策划人。 */
  function deleteOrderAttachment(file: any) {
    const orderId = detailOrder?.id;
    if (!file?.id || !orderId) return;
    askConfirm("删除附件", `确认删除附件「${file.file_name}」？删除后不可恢复。`, async () => {
      busy = true;
      try {
        await api.delete(`/api/attachments/${encodeURIComponent(file.id)}`);
        await loadDetailAttachments(orderId);
        notify("附件已删除");
      } catch (e) {
        notify(e instanceof Error ? e.message : "附件删除失败", true);
      } finally { busy = false; }
    });
  }
  /** 是否可以在详情页删除该订单的附件（与后端权限保持一致）。 */
  function canDeleteOrderAttachment(order: any) {
    if (!order) return false;
    if (hasAnyRole(data.identity, orderManageRoles)) return true;
    const uid = data.identity?.uid;
    return [order.created_by_uid, order.designer_uid, order.planner_uid].some((value) => value != null && value === uid);
  }
  async function submitProject() {
    const name = newProject.trim();
    if (!name) {
      notify("请填写项目名称", true);
      return;
    }
    if (!customerId) {
      notify("请先在客户管理中选择客户", true);
      return;
    }
    busy = true;
    try {
      const result = await api.post<{ data: Project }>("/api/projects", {
        customer_id: customerId,
        name,
        owner: newOwner,
      });
      await refresh();
      customerId = result.data.customer_id;
      projectId = result.data.id;
      newProject = "";
      newOwner = "";
      showProjectForm = false;
      notify("项目已创建");
    } catch (e) {
      notify(e instanceof Error ? e.message : "项目创建失败", true);
    } finally {
      busy = false;
    }
  }
  function setExecutionCompanies(rows: ExecutionCompanyRow[]) {
    executionCompanies = Array.isArray(rows) ? rows : [];
  }
  function supplierOptions(index: number, query: string): SupplierOption[] {
    const product = products[index];
    const productName = String(product?.name || '').trim().toLowerCase();
    const keyword = query.trim().toLowerCase();
    const limit = 8;
    if (!productName && !keyword) return [];
    const suppliers = catalogSuppliers.filter(({ vendor }) => vendor.toLowerCase().includes(keyword));
    const options: SupplierOption[] = suppliers.filter(({ cost }) =>
      productName && cost.name.toLowerCase().includes(productName) && cost.cost_unit > 0 && sameCostUnit(product.unit, cost.unit)
    ).sort((a, b) => Number(b.cost.name.trim().toLowerCase() === productName) - Number(a.cost.name.trim().toLowerCase() === productName)).slice(0, limit);
    if (!keyword) return options;
    const seen = new Set(options.map(({ vendor }) => vendor.toLowerCase()));
    for (const { vendor } of suppliers) {
      if (options.length >= limit) break;
      const key = vendor.toLowerCase();
      if (seen.has(key)) continue;
      options.push({ vendor });
      seen.add(key);
    }
    return options;
  }
  function openVendorPicker(index: number) {
    vendorPickerIndex = index;
  }
  function closeVendorPicker(index?: number) {
    if (index === undefined || vendorPickerIndex === index) vendorPickerIndex = null;
  }
  // 同名产品可能对应多个供应商/成本：去重后用于判断是否需要让用户选择。
  function costMatches(index: number): SupplierOption[] {
    const product = products[index];
    const productName = String(product?.name || '').trim().toLowerCase();
    if (!productName) return [];
    const seen = new Set<string>();
    return catalogSuppliers
      .filter(({ cost }) => cost.cost_unit > 0 && cost.name.trim().toLowerCase() === productName && sameCostUnit(product.unit, cost.unit))
      .filter(({ vendor, cost }) => {
        const key = `${vendor}|${cost.cost_unit}|${cost.unit || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }
  function applySupplierOption(index: number, option: SupplierOption, manual = true) {
    const product = products[index];
    if (!product) return;
    if (!option.cost) {
      updateProduct(index, 'vendor', option.vendor);
      vendorPickerIndex = null;
      return;
    }
    products[index] = {
      ...product,
      cost_unit: (option.cost.cost_unit / 100).toFixed(2),
      vendor: option.vendor,
      cost_catalog_id: option.cost.id,
      cost_manual: manual,
    };
    products = [...products];
    if (manual) orderFormDirty = true;
    vendorPickerIndex = null;
  }
  async function togglePaymentStatus(order: any) {
    if (!desk.canManageOrders) {
      notify("没有修改结款状态的权限", true);
      return;
    }
    const next = (order.payment_status || "未结款") === "已结款" ? "未结款" : "已结款";
    busy = true;
    try {
      const response = await apiFetch(`/api/orders/${encodeURIComponent(order.id)}/payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_status: next }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || payload.message || "结款状态更新失败");
      }
      await refresh();
      notify(`订单已标记为${next}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "结款状态更新失败", true);
    } finally {
      busy = false;
    }
  }
  function requireCatalogManager() {
    if (hasAnyRole(data.identity, catalogManageRoles)) return true;
    notify("当前身份没有维护报价成本库的权限", true);
    return false;
  }
  async function updateQuoteCustomer(sourceId: string, customerId: string, linked: boolean) {
    await api.patch("/api/catalog/sources", { source_id: sourceId, customer_id: customerId, linked });
    catalogSources = catalogSources.map((source: Record<string, any>) => {
      if (source.id !== sourceId) return source;
      const ids = new Set<string>(source.customer_ids || []);
      if (linked) ids.add(customerId);
      else ids.delete(customerId);
      return { ...source, customer_ids: [...ids] };
    });
  }
  async function previewCatalogFile(file: File, targetId = "") {
    if (busy || !requireCatalogManager()) return;
    busy = true;
    catalogImportPreview = null;
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      form.append("mode", "preview");
      const response = await apiFetch("/api/catalog/import", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.message || "文件解析失败");
      if (!targetId && (!catalogSourceOpen || catalogSourceFile !== file)) return;
      catalogImportFile = file;
      catalogImportOwner = "";
      catalogImportLibraryName = "";
      catalogImportTargetId = targetId;
      catalogImportPreview = result.data;
    } catch (e) {
      const message = e instanceof Error ? e.message : "文件解析失败";
      if (targetId) notify(message, true);
      else if (catalogSourceOpen && catalogSourceFile === file) catalogSourceFileError = message;
    } finally { busy = false; }
  }
  function setCatalogSourceFile(file: File | null) {
    catalogSourceFileError = !file ? "" :
      !/\.(xlsx?|csv)$/i.test(file.name) ? "请选择 XLSX、XLS 或 CSV 文件。" :
      !file.size ? "文件为空，请换一个文件。" :
      file.size > 10 * 1024 * 1024 ? "资料库文件不能超过 10 MB。" : "";
    catalogSourceFile = catalogSourceFileError ? null : file;
  }
  function cancelCatalogImport() {
    catalogImportFile = null;
    catalogImportOwner = "";
    catalogImportLibraryName = "";
    catalogImportTargetId = "";
    catalogImportPreview = null;
  }
  function openCatalogSourceForm() {
    if (!requireCatalogManager()) return;
    catalogSourceName = "";
    catalogSourceLibraryName = "";
    setCatalogSourceFile(null);
    catalogSourceOpen = true;
  }
  async function submitCatalogSourceForm() {
    if (busy || !requireCatalogManager()) return;
    const owner = catalogSourceName.trim();
    const libraryName = catalogSourceLibraryName.trim();
    if (catalogKind === "cost" && !owner) {
      notify("请填写厂商名称", true);
      return;
    }
    if (!libraryName) {
      notify(`请填写${catalogKind === "quote" ? "报价库" : "成本库"}名称`, true);
      return;
    }
    if (!catalogSourceFile) {
      notify("请上传配置文件，新增资料库会以文件内容作为条目数据", true);
      return;
    }
    const file = catalogSourceFile;
    catalogSourceFileError = "";
    await previewCatalogFile(file);
    if (!catalogImportPreview) return;
    catalogImportOwner = owner;
    catalogImportLibraryName = libraryName;
    catalogSourceOpen = false;
    catalogSourceName = "";
    catalogSourceLibraryName = "";
    setCatalogSourceFile(null);
  }
  function beginCatalogReupload(sourceId: string) {
    if (!requireCatalogManager()) return false;
    catalogImportTargetId = sourceId;
    return true;
  }
  async function onCatalogReuploadChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    await previewCatalogFile(file, catalogImportTargetId);
  }
  async function confirmCatalogImport() {
    if (busy || !requireCatalogManager() || !catalogImportFile || !catalogImportPreview || (catalogKind === "cost" && !catalogImportPreview.valid_rows)) return;
    if (catalogImportTargetId) {
      const source = catalogSources.find((item) => item.id === catalogImportTargetId);
      const sourceName = source?.library_name || source?.owner_name || "当前资料库";
      if (!await requestConfirm("替换资料库", `将用新文件替换“${sourceName}”的全部有效条目，历史订单不受影响。确定继续吗？`)) return;
    }
    if (!catalogImportTargetId && catalogKind === "cost" && !catalogImportOwner.trim()) {
      notify("请填写厂商名称", true);
      return;
    }
    busy = true;
    try {
      const form = new FormData();
      form.append("file", catalogImportFile, catalogImportFile.name);
      form.append("source_id", catalogImportTargetId);
      form.append("kind", catalogKind);
      form.append("owner_name", catalogImportOwner.trim());
      form.append("library_name", catalogImportLibraryName.trim());
      form.append("mode", "import");
      form.append("replace", "true");
      form.append("actor", creatorName || "财务人员");
      const response = await apiFetch("/api/catalog/import", { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || result.message || "文件导入失败");
      cancelCatalogImport();
      catalogSourceId = result.data.source_id;
      await refresh();
      notify(catalogKind === "quote" ? "报价表已保存" : `已导入 ${result.data.imported} 条成本记录${result.data.ignored ? `，忽略 ${result.data.ignored} 条` : ""}`);
    } catch (e) { notify(e instanceof Error ? e.message : "文件导入失败", true); }
    finally { busy = false; }
  }
  /** 列表只带订单摘要，产品行/成本行/关联报销在打开详情或编辑时单独取一次。 */
  async function fetchOrderDetail(id: string): Promise<any> {
    const result = await api.get<{ data: any }>(`/api/orders/${encodeURIComponent(id)}`);
    return result.data;
  }
  async function loadDetailLines(order: any) {
    if (!order?.id || order.products) return;
    detailLinesLoading = true;
    try {
      const full = await fetchOrderDetail(order.id);
      if (detailOrder?.id === order.id) detailOrder = full;
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : "订单明细加载失败", true);
    } finally {
      detailLinesLoading = false;
    }
  }
  function openDetail(order: any, pushHistory = true) {
    if (!order) return;
    if (pushHistory && currentAppPath() !== `/orders/${order.id}`) pushState(appPath(`/orders/${order.id}`), {});
    view = "overview";
    editingOrderId = "";
    orderFormDirty = false;
    detailOrder = order;
    detailAttachments = [];
    void loadDetailLines(order);
    loadDetailAttachments(order.id);
  }
  async function editOrder(order: any, pushHistory = true) {
    if (pushHistory && currentAppPath() !== `/orders/${order.id}/edit`) pushState(appPath(`/orders/${order.id}/edit`), {});
    let target = order;
    if (!order.products) {
      busy = true;
      try {
        target = await fetchOrderDetail(order.id);
      } catch (reason) {
        notify(reason instanceof Error ? reason.message : "订单明细加载失败", true);
        view = "overview";
        return;
      } finally {
        busy = false;
      }
    }
    editingOrderId = target.id;
    customerId = target.customer_id;
    projectId = target.project_id;
    orderDate = target.order_date;
    deliveryDate = target.delivery_date || "";
    orderSource = target.order_source || "";
    designer = target.designer || "";
    designerUid = target.designer_uid || null;
    planner = target.planner || "";
    plannerUid = target.planner_uid || null;
    executionCompany = target.execution_company || "";
    paymentStatus = target.payment_status || "未结款";
    status = target.status === "已完成" ? "已完成" : "已提交";
    createdBy = target.created_by || creatorName;
    note = target.note || "";
    products = mergeCostsIntoProducts(target.products, target.costs);
    vendorPickerIndex = null;
    detailOrder = null;
    view = "entry";
    orderFormDirty = false;
  }
  // 固定厂商成本已并入产品明细：按同名把历史成本挂到产品行，无法对应的成本保留为仅含成本的明细行，避免编辑时丢失。
  function mergeCostsIntoProducts(productList: any[], costList: any[]): any[] {
    const { pairs, remaining } = pairOrderCosts(productList || [], costList || []);
    // 成本以行合计展示；用合计/数量反算单价，避免两位小数单价导致行合计回显偏差。
    const costUnitOf = (cost: any, fallback: unknown) => {
      const subtotal = Number(cost?.subtotal);
      const quantity = Number(cost?.quantity);
      if (Number.isFinite(subtotal) && subtotal > 0 && Number.isFinite(quantity) && quantity > 0) return subtotal / quantity;
      return cost?.unit_price ?? cost?.cost_unit ?? fallback ?? 0;
    };
    const merged = pairs.map(({ product, cost }) => {
      const base = { vendor: "", cost_unit: 0, line_id: crypto.randomUUID(), advance: false, ...product };
      if (!cost) return base;
      return { ...base, vendor: cost.vendor || "", cost_unit: costUnitOf(cost, base.cost_unit), cost_catalog_id: cost.catalog_id, cost_manual: !cost.catalog_id };
    });
    for (const cost of remaining) {
      merged.push({ name: cost.name, unit: cost.unit || "项", quantity: cost.quantity ?? 1, unit_price: 0, cost_unit: costUnitOf(cost, 0), vendor: cost.vendor || "", specification: "", remark: "", cost_catalog_id: cost.catalog_id, cost_manual: !cost.catalog_id, line_id: crypto.randomUUID(), advance: false, extra_costs: [] });
    }
    return merged;
  }
  function newProductRow() { return { name: "", quantity: 1, unit: "项", unit_price: 0, cost_unit: 0, vendor: "", subtotal: 0, specification: "", remark: "", line_id: crypto.randomUUID(), advance: false, extra_costs: [] }; }
  function addProduct() { products = [...products, newProductRow()]; orderFormDirty = true; }
  async function removeProduct(index: number) {
    const product = products[index];
    if (!product || product.advance_reimbursement?.locked) return;
    if (product.advance_reimbursement && !await requestConfirm('删除产品', '保存订单时将同时移除该行待上传证明的报销。确定删除产品吗？')) return;
    products = products.filter((item) => item.line_id !== product.line_id);
    vendorPickerIndex = null;
    orderFormDirty = true;
  }
  async function setProductAdvance(index: number, enabled: boolean) {
    const product = products[index];
    if (!product || product.advance_reimbursement?.locked) return;
    if (!enabled && product.advance_reimbursement && !await requestConfirm('取消个人垫付', '保存订单时将移除该行待上传证明的报销。确定取消垫付吗？')) return;
    const currentIndex = products.findIndex((item) => item.line_id === product.line_id);
    if (currentIndex >= 0) updateProduct(currentIndex, 'advance', enabled);
  }
  function setProductAdvanceScope(index: number, scope: OrderAdvanceScope) {
    const product = products[index];
    if (!product?.advance || product.advance_reimbursement?.locked || product.advance_scope === scope) return;
    const extras = product.extra_costs || [];
    // 首次选择额外成本时勾选已有费用。用户逐笔调整后，再切回时保留已选项。
    const extraCosts = scope === 'extras' && !extras.some((extra: any) => extra.included_in_advance)
      ? extras.map((extra: any) => ({ ...extra, included_in_advance: true }))
      : extras;
    products[index] = { ...product, advance_scope: scope, extra_costs: extraCosts };
    products = [...products];
    orderFormDirty = true;
  }
  function addExtraCost(index: number) {
    const product = products[index];
    if (!product) return;
    products[index] = { ...product, extra_costs: [...(product.extra_costs || []), { name: "", vendor: "", amount: "", line_id: crypto.randomUUID() }] };
    products = [...products];
    orderFormDirty = true;
  }
  function removeExtraCost(index: number, extraIndex: number) {
    const product = products[index];
    if (!product) return;
    if (product.advance_reimbursement?.locked && product.advance_scope === 'extras' && product.extra_costs?.[extraIndex]?.included_in_advance) return;
    products[index] = { ...product, extra_costs: (product.extra_costs || []).filter((_: any, i: number) => i !== extraIndex) };
    products = [...products];
    orderFormDirty = true;
  }
  function updateExtraCost(index: number, extraIndex: number, key: string, value: unknown) {
    const product = products[index];
    const extra = product?.extra_costs?.[extraIndex];
    if (!product || !extra) return;
    if (key === 'included_in_advance' && product.advance_reimbursement?.locked) return;
    const extraCosts = [...product.extra_costs];
    extraCosts[extraIndex] = { ...extra, [key]: value };
    products[index] = { ...product, extra_costs: extraCosts };
    products = [...products];
    orderFormDirty = true;
  }
  function updateProduct(index: number, key: string, value: unknown) {
    const product = products[index];
    if (!product) return;
    // 手动修改名称意味着不再对应库内条目，取消报价匹配；自动匹配到的成本一并清空，失焦时按新名称重新匹配。
    if (key === "name") {
      const hadAutoCost = Boolean(product.cost_catalog_id) && !product.cost_manual;
      products[index] = { ...product, catalog_id: undefined, cost_catalog_id: hadAutoCost ? undefined : product.cost_catalog_id, cost_unit: hadAutoCost ? 0 : product.cost_unit, vendor: hadAutoCost ? "" : product.vendor, [key]: value };
      vendorPickerIndex = null;
    } else if (key === "vendor" || key === "cost_unit") {
      if (String(value ?? '') === String(product[key] ?? '')) return;
      // 更换供应商时清空原供应商的库内价格，手填价格仍可继续编辑。
      const previousCatalogPrice = key === 'vendor' && Boolean(product.cost_catalog_id);
      products[index] = { ...product, cost_unit: previousCatalogPrice ? '' : product.cost_unit, cost_catalog_id: undefined, cost_manual: true, [key]: value };
    } else {
      products[index] = { ...product, [key]: value };
    }
    products = [...products];
    orderFormDirty = true;
  }
  const quoteSourcesById = $derived(new Map<string, { owner_name: string; customer_ids?: string[] }>(
    catalogSources.filter((source: any) => source.kind === "quote").map((source: any) => [source.id, source])
  ));
  function quoteCustomerPriority(item: QuoteCatalog) {
    if (!customerId) return 0;
    if (!item.source_id) return !item.customer_name ? 0 : item.customer_name === selectedCustomer ? 2 : -1;
    const source = quoteSourcesById.get(item.source_id);
    if (source?.customer_ids?.includes(customerId)) return 2;
    return source?.owner_name === "通用客户报价" && !source.customer_ids?.length ? 0 : -1;
  }
  function quoteOptions(name: string) {
    const keyword = name.trim().toLowerCase();
    if (!keyword) return [];
    const matches = catalogQuote.filter((item) => {
      const text = item.name.toLowerCase();
      const customerMatch = quoteCustomerPriority(item) >= 0;
      const projectMatch = !selectedProject || !item.project_name || item.project_name === selectedProject;
      return item.price_incl_tax > 0 && customerMatch && projectMatch && text.includes(keyword);
    });
    return matches.sort((a, b) => {
      const aExact = a.name.toLowerCase() === keyword ? 1 : 0;
      const bExact = b.name.toLowerCase() === keyword ? 1 : 0;
      const aContext = quoteCustomerPriority(a) + (a.project_name === selectedProject ? 1 : 0);
      const bContext = quoteCustomerPriority(b) + (b.project_name === selectedProject ? 1 : 0);
      return bExact - aExact || bContext - aContext;
    });
  }
  function costVendorOf(item: CostCatalog) {
    if (item.supplier_name?.trim()) return item.supplier_name.trim();
    try {
      const raw = JSON.parse(item.raw_data || '{}');
      const vendor = String(raw?.vendor || raw?.supplier || '').trim();
      if (vendor) return vendor;
    } catch { /* 旧条目没有可用的供应商快照，回退到资料库所属供应商。 */ }
    return item.source_owner?.trim() || '';
  }
  function sameCostUnit(productUnit: unknown, costUnit: string) {
    const normalize = (unit: unknown) => String(unit || '项').trim().normalize('NFKC').toLowerCase();
    return normalize(productUnit) === normalize(costUnit);
  }
  function applyProductCost(index: number) {
    const product = products[index];
    if (!product || product.cost_manual) return;
    const matches = costMatches(index);
    if (!matches.length) return;
    // 只有一个同名成本项时直接带出供应商和成本单价。
    if (matches.length === 1) {
      applySupplierOption(index, matches[0], false);
      return;
    }
    // 同名成本有多条时不要替用户随便选一条：保持已有选择，否则打开供应商候选菜单供选择。
    if (product.cost_catalog_id || product.vendor || Number(product.cost_unit) > 0) return;
    openVendorPicker(index);
  }
  function applyProductCatalog(index: number, value: string) {
    const item = catalogQuote.find((entry) => entry.id === value);
    const product = products[index];
    if (!item || !product) return;
    const changingProduct = String(product.name || '').trim().toLowerCase() !== item.name.trim().toLowerCase()
      || String(product.unit || '项').trim().toLowerCase() !== String(item.unit || '项').trim().toLowerCase();
    products[index] = {
      ...product,
      name: item.name,
      unit: item.unit || "项",
      unit_price: (item.price_incl_tax / 100).toFixed(2),
      ...(changingProduct ? { cost_unit: "0.00", vendor: "", cost_catalog_id: undefined, cost_manual: false } : {}),
      specification: item.specification || "",
      catalog_id: item.id,
    };
    products = [...products];
    orderFormDirty = true;
    // 报价库命中后再按同名成本库覆盖成本，保证成本取供应商报价。
    applyProductCost(index);
  }
  function matchProductCatalog(index: number) {
    const product = products[index];
    if (!product || !String(product.name || "").trim()) return;
    if (product.catalog_id) return;
    const name = String(product.name).trim().toLowerCase();
    const matches = quoteOptions(name).filter((item) => item.name.trim().toLowerCase() === name);
    if (matches.length === 1) applyProductCatalog(index, matches[0].id);
    else applyProductCost(index);
  }
  function startNewOrder() {
    editingOrderId = "";
    submissionKey = crypto.randomUUID();
    detailOrder = null;
    customerId = "";
    projectId = "";
    orderDate = data.today;
    deliveryDate = "";
    orderSource = "";
    designer = "";
    designerUid = null;
    planner = "";
    plannerUid = null;
    executionCompany = "";
    status = "已提交";
    paymentStatus = "未结款";
    createdBy = creatorName;
    note = "";
    noteFiles = [];
    products = [newProductRow()];
    vendorPickerIndex = null;
    view = "entry";
    orderFormDirty = false;
  }
  function markOrderDirty() { orderFormDirty = true; }
  function toggleOrder(id: string) {
    selectedOrderIds = selectedOrderIds.includes(id)
      ? selectedOrderIds.filter((item) => item !== id)
      : [...selectedOrderIds, id];
  }
  function toggleFilteredOrders() {
    const ids = new Set(selectedOrderIds);
    if (allFilteredSelected)
      filteredOrders.forEach((order) => ids.delete(order.id));
    else filteredOrders.forEach((order) => ids.add(order.id));
    selectedOrderIds = [...ids];
  }
  function openExport(ids: string[]) {
    if (!desk.canExportOrders) return;
    selectedOrderIds = [...new Set(ids)].filter((id) => orders.some((order) => order.id === id));
    if (!selectedOrderIds.length) { notify("请选择要导出的订单", true); return; }
    const first = orders.find((order) => selectedOrderIds.includes(order.id));
    exportTitle = first ? `${first.project_name || first.customer_name || "订单"}结算明细` : "订单结算明细";
    exportPartyA = first?.customer_name || "";
    exportPartyB = "";
    exportContract = "";
    exportFollowA = first?.order_source || "";
    exportFollowB = creatorName || "";
    exportContactPhone = "";
    exportRemarkOrder = false;
    exportExpand = true;
    exportTotal = true;
    exportSign = true;
    exportMode = "detail";
    showExport = true;
  }
  function setBulkMode(enabled: boolean) {
    if (bulkRunning) return;
    bulkMode = enabled;
    bulkOrderIds = [];
    bulkResult = null;
  }
  function toggleBulkOrder(id: string) {
    if (bulkRunning) return;
    bulkOrderIds = bulkOrderIds.includes(id) ? bulkOrderIds.filter((item) => item !== id) : [...bulkOrderIds, id];
  }
  function toggleBulkPage() {
    if (bulkRunning) return;
    const ids = new Set(bulkOrderIds);
    if (pagedOrders.every((order) => ids.has(order.id))) pagedOrders.forEach((order) => ids.delete(order.id));
    else pagedOrders.forEach((order) => ids.add(order.id));
    bulkOrderIds = [...ids];
  }
  async function runBulkOrders(operation: "delete" | "已结款" | "未结款") {
    if (busy || bulkRunning || !bulkOrderIds.length) return;
    if (operation === "delete" ? !desk.canDeleteOrders : !desk.canManageOrders) return;
    const targets = orders.filter((order) => bulkOrderIds.includes(order.id));
    if (!targets.length) return;
    const title = operation === "delete" ? "批量删除订单" : `批量标记${operation}`;
    const text = operation === "delete"
      ? `确认删除选中的 ${targets.length} 笔订单？删除后不可恢复。`
      : `确认将选中的 ${targets.length} 笔订单全部标记为${operation}？`;
    if (!await requestConfirm(title, text)) return;
    bulkRunning = true;
    busy = true;
    bulkProgress = 0;
    bulkResult = null;
    const failed: Array<{ id: string; code: string; message: string }> = [];
    let success = 0;
    let refreshError = "";
    try {
      // Each request retains the existing server authorization and audit behavior.
      for (const order of targets) {
        try {
          const path = `/api/orders/${encodeURIComponent(order.id)}`;
          if (operation === "delete") await api.delete(path);
          else await api.post(`${path}/payment`, { payment_status: operation });
          success += 1;
        } catch (reason) {
          failed.push({ id: order.id, code: order.code, message: reason instanceof Error ? reason.message : "操作失败" });
        }
        bulkProgress += 1;
      }
      bulkOrderIds = failed.map((item) => item.id);
      if (operation === "delete") {
        const failedIds = new Set(failed.map((item) => item.id));
        const deletedIds = new Set(targets.filter((item) => !failedIds.has(item.id)).map((item) => item.id));
        selectedOrderIds = selectedOrderIds.filter((id) => !deletedIds.has(id));
      }
      try { await refresh(); } catch (reason) { refreshError = reason instanceof Error ? reason.message : "数据刷新失败"; }
      bulkResult = { success, failed, refreshError };
      notify(`处理完成：成功 ${success} 笔${failed.length ? `，失败 ${failed.length} 笔` : ""}`, failed.length > 0 || !!refreshError);
    } finally {
      busy = false;
      bulkRunning = false;
    }
  }
  function downloadExport() {
    if (!desk.canExportOrders) return;
    if (!selectedOrderIds.length) { notify("请选择要导出的订单", true); return; }
    const params = new URLSearchParams({
      from: filterFrom,
      to: filterTo,
      creator: filterCreator,
      owner: filterOwner,
      customer: filterCustomer,
      project: filterProject,
      ids: selectedOrderIds.join(","),
      columns: selectedColumns.join(","),
      mode: exportMode,
      title: exportTitle,
      contract: exportContract,
      partyA: exportPartyA,
      partyB: exportPartyB,
      followA: exportFollowA,
      followB: exportFollowB,
      contactPhone: exportContactPhone,
      remarkOrder: String(exportRemarkOrder),
      expand: String(exportExpand),
      total: String(exportTotal),
      sign: String(exportSign),
      actor: creatorName || "查看模式",
    });
    window.location.href = appPath(`/api/orders/export?${params}`);
    showExport = false;
  }
  async function copyExportTable() {
    const selectedOrders = filteredOrders.filter((order) => selectedOrderIds.includes(order.id));
    if (!selectedOrders.length) {
      notify("请选择要复制的订单", true);
      return;
    }
    const clean = (value: unknown) => String(value ?? "").replace(/[\t\r\n]+/g, " ");
    const advanceAmount = (order: any) => (order.advances || []).reduce((sum: number, item: any) => sum + Number(item.amount || 0), 0);
    const valueFor = (order: any, key: string, product?: any) => {
      const productsForText = order.products || [];
      const values: Record<string, unknown> = {
        code: order.code, order_date: order.order_date, customer_name: order.customer_name,
        project_name: order.project_name, project_owner: order.project_owner, order_source: order.order_source,
        designer: order.designer, delivery_date: order.delivery_date,
        payment_status: order.payment_status, service_name: order.service_name, quantity: order.quantity, unit: order.unit,
        quote_amount: Number(order.quote_amount || 0) / 100, cost_amount: Number(order.cost_amount || 0) / 100,
        advance_amount: advanceAmount(order), profit: Number(order.quote_amount || 0) / 100 - Number(order.cost_amount || 0) / 100 - advanceAmount(order),
        created_by: order.created_by, status: order.status, note: order.note, reimbursement_status: order.reimbursement_status,
        product_name: product?.name ?? productsForText.map((item: any) => item.name).join("、"),
        product_specification: product?.specification ?? productsForText.map((item: any) => item.specification).filter(Boolean).join("；"),
        product_remark: product?.remark ?? productsForText.map((item: any) => item.remark).filter(Boolean).join("；"),
        product_quantity: product?.quantity ?? productsForText.map((item: any) => item.quantity).join("、"),
        product_unit: product?.unit ?? productsForText.map((item: any) => item.unit).join("、"),
        product_unit_price: product?.unit_price ?? productsForText.map((item: any) => item.unit_price).join("、"),
        product_subtotal: product ? Number(product.quantity || 0) * Number(product.unit_price || 0) : Number(order.quote_amount || 0) / 100,
      };
      return clean(values[key]);
    };
    let lines: string[][];
    if (exportMode === "settlement") {
      lines = [["分类", "产品名称", "制作要求", "单位", "数量", "单价（元）", "金额（元）", "订单编号", "备注"]];
      for (const order of selectedOrders) for (const product of order.products || []) lines.push([
        product.category || "其他", product.name, product.specification || "", product.unit || "项", product.quantity,
        product.unit_price, Number(product.quantity || 0) * Number(product.unit_price || 0), order.code,
        // 行备注优先，未填时回退到订单备注，和历史导出口径一致。
        product.remark || (exportRemarkOrder ? (order.note ? `${order.note}（${order.code}）` : order.code) : (order.note || "")),
      ].map(clean));
      if (exportTotal) lines.push(["合计", "", "", "", "", "", selectedOrders.reduce((sum, order) => sum + Number(order.quote_amount || 0) / 100, 0), "", ""].map(clean));
      if (exportSign) lines.push(["甲方（盖章）", "", "", "乙方（盖章）", "", "", "", "", ""]);
    } else {
      const labels = new Map(exportColumns.map(([key, label]) => [key, label]));
      lines = [selectedColumns.map((key) => labels.get(key) || key)];
      for (const order of selectedOrders) {
        const productsToWrite = exportExpand && order.products?.length ? order.products : [undefined];
        for (const product of productsToWrite) lines.push(selectedColumns.map((key) => valueFor(order, key, product)));
      }
      if (exportTotal) {
        const monetaryKeys = new Set(["quote_amount", "cost_amount", "advance_amount", "profit", "product_subtotal"]);
        const labelKey = selectedColumns.find((key) => !monetaryKeys.has(key));
        const quote = selectedOrders.reduce((sum, order) => sum + Number(order.quote_amount || 0) / 100, 0);
        const cost = selectedOrders.reduce((sum, order) => sum + Number(order.cost_amount || 0) / 100, 0);
        const advance = selectedOrders.reduce((sum, order) => sum + advanceAmount(order), 0);
        const totals: Record<string, number> = { quote_amount: quote, cost_amount: cost, advance_amount: advance, profit: quote - cost - advance, product_subtotal: quote };
        lines.push(selectedColumns.map((key) => key === labelKey ? "合计" : key in totals ? clean(totals[key]) : ""));
      }
    }
    const text = lines.map((row) => row.join("\t")).join("\n");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      notify(`已复制 ${lines.length - 1} 行表格，可直接粘贴到 Excel`);
    } catch {
      notify("复制失败，请改用下载 Excel", true);
    }
  }
  function toggleColumn(key: string) {
    selectedColumns = selectedColumns.includes(key)
      ? selectedColumns.filter((item) => item !== key)
      : [...selectedColumns, key];
  }
  function toggleOrderColumn(key: string) {
    visibleOrderColumns = visibleOrderColumns.includes(key)
      ? visibleOrderColumns.filter((item) => item !== key)
      : [...visibleOrderColumns, key];
  }
  function deleteOrder(order: Order) {
    askConfirm("删除订单", `确认删除订单“${order.service_name}”（${order.code}）？删除后不可恢复。`, async () => {
      busy = true;
      try {
        await api.delete(`/api/orders/${encodeURIComponent(order.id)}`);
        selectedOrderIds = selectedOrderIds.filter((id) => id !== order.id);
        await refresh();
        notify("订单已删除");
      } catch (e) {
        notify(e instanceof Error ? e.message : "订单删除失败", true);
      } finally { busy = false; }
    });
  }
  // 接单设计师、录入人（执行）或管理角色可将“已提交”的订单标记为已完成。
  function canCompleteOrder(order: any) {
    if (!order || order.status === "已完成") return false;
    const identity = data.identity;
    return identity.uid === order.designer_uid || identity.uid === order.created_by_uid || hasAnyRole(identity, orderManageRoles);
  }
  function openCompleteOrder(order: any) {
    if (!canCompleteOrder(order)) { notify("没有完成该订单的权限", true); return; }
    completeOrderTarget = order;
    completeOrderFiles = [];
    showCompleteOrder = true;
  }
  function onCompleteOrderFilesChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = "";
    const isAllowed = (file: File) => /^image\/(png|jpe?g|gif|webp)$/i.test(file.type) || file.type === "application/pdf";
    const rejected = files.filter((file) => !isAllowed(file));
    const oversized = files.filter((file) => isAllowed(file) && file.size > 10 * 1024 * 1024);
    const kept = files.filter((file) => isAllowed(file) && file.size <= 10 * 1024 * 1024);
    completeOrderFiles = [...completeOrderFiles, ...kept].slice(0, 20);
    const messages: string[] = [];
    if (rejected.length) messages.push(`${rejected.length} 个文件不是图片或 PDF，已忽略`);
    if (oversized.length) messages.push(`${oversized.length} 个文件超过 10MB，已忽略`);
    if (messages.length) notify(messages.join("；"), true);
  }
  function removeCompleteOrderFile(index: number) {
    completeOrderFiles = completeOrderFiles.filter((_, i) => i !== index);
  }
  async function submitCompleteOrder() {
    const target = completeOrderTarget;
    if (!target) return;
    if (data.identity.uid === target.designer_uid && !completeOrderFiles.length) {
      notify("设计师完成订单前必须上传设计图", true);
      return;
    }
    busy = true;
    try {
      const form = new FormData();
      for (const file of completeOrderFiles) form.append("files", file, file.name);
      const response = await apiFetch(`/api/orders/${encodeURIComponent(target.id)}/complete`, { method: "POST", body: form });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error?.message || payload.message || "完成订单失败");
      }
      showCompleteOrder = false;
      completeOrderTarget = null;
      completeOrderFiles = [];
      await refresh();
      notify("订单已标记为已完成");
    } catch (e) {
      notify(e instanceof Error ? e.message : "完成订单失败", true);
    } finally {
      busy = false;
    }
  }


  const desk = {} as Record<string, any>;
  Object.defineProperty(desk, "view", { get: () => view, set: (value) => { view = value; } });
  Object.defineProperty(desk, "workMode", { get: () => workMode, set: (value) => { setWorkMode(value); } });
  Object.defineProperty(desk, "canWrite", { get: () => hasAnyRole(data.identity, orderCreateRoles) });
  Object.defineProperty(desk, "canExportOrders", { get: () => hasAnyRole(data.identity, orderExportRoles) });
  Object.defineProperty(desk, "canManageOrders", { get: () => hasAnyRole(data.identity, orderManageRoles) });
  Object.defineProperty(desk, "canFinance", { get: () => hasAnyRole(data.identity, reimbursementActionRoles) });
  Object.defineProperty(desk, "canViewAllOrders", { get: () => hasAnyRole(data.identity, orderViewAllRoles) });
  // 设计师、策划人员只需要处理自己的订单，不展示销售/成本/毛利等统计汇总。
  Object.defineProperty(desk, "showOrderStatistics", { get: () => !["designer", "planner"].includes(data.identity.role) });
  Object.defineProperty(desk, "canViewAllReimbursements", { get: () => canViewAllReimbursements });
  Object.defineProperty(desk, "canManageReimbursements", { get: () => canReviewReimbursements });
  Object.defineProperty(desk, "canDeleteOrders", { get: () => hasAnyRole(data.identity, orderDeleteRoles) });
  Object.defineProperty(desk, "canManageCatalog", { get: () => hasAnyRole(data.identity, catalogManageRoles) });
  Object.defineProperty(desk, "canViewCatalog", { get: () => hasAnyRole(data.identity, catalogViewRoles) });
  Object.defineProperty(desk, "canManageEmployees", { get: () => hasAnyRole(data.identity, employeeManageRoles) });
  Object.defineProperty(desk, "canManageExecutionCompanies", { get: () => hasAnyRole(data.identity, executionCompanyManageRoles) });
  Object.defineProperty(desk, "canAccessEmployeePage", { get: () => hasAnyRole(data.identity, employeeManageRoles) || hasAnyRole(data.identity, executionCompanyManageRoles) });
  Object.defineProperty(desk, "visitor", { get: () => data.visitor });
  Object.defineProperty(desk, "identity", { get: () => data.identity });
  Object.defineProperty(desk, "isEmbedded", { get: () => isEmbedded });
  Object.defineProperty(desk, "onArtifactGateway", { get: () => onArtifactGateway });
  Object.defineProperty(desk, "customers", { get: () => customers, set: (value) => { customers = value; } });
  Object.defineProperty(desk, "projects", { get: () => projects, set: (value) => { projects = value; } });
  Object.defineProperty(desk, "catalogQuote", { get: () => catalogQuote, set: (value) => { catalogQuote = value; } });
  Object.defineProperty(desk, "catalogCost", { get: () => catalogCost, set: (value) => { catalogCost = value; } });
  Object.defineProperty(desk, "catalogLoaded", { get: () => catalogLoaded });
  Object.defineProperty(desk, "catalogLoading", { get: () => catalogLoading });
  desk.ensureCatalog = ensureCatalog;
  Object.defineProperty(desk, "employees", { get: () => employees, set: (value) => { employees = value; } });
  Object.defineProperty(desk, "catalogSources", { get: () => catalogSources, set: (value) => { catalogSources = value; } });
  Object.defineProperty(desk, "orders", { get: () => orders, set: (value) => { orders = value; } });
  Object.defineProperty(desk, "customerId", { get: () => customerId, set: (value) => { customerId = value; } });
  Object.defineProperty(desk, "projectId", { get: () => projectId, set: (value) => { projectId = value; } });
  Object.defineProperty(desk, "orderDate", { get: () => orderDate, set: (value) => { orderDate = value; } });
  Object.defineProperty(desk, "createdBy", { get: () => createdBy, set: (value) => { createdBy = value; } });
  Object.defineProperty(desk, "note", { get: () => note, set: (value) => { note = value; } });
  Object.defineProperty(desk, "noteFiles", { get: () => noteFiles, set: (value) => { noteFiles = value; } });
  Object.defineProperty(desk, "deliveryDate", { get: () => deliveryDate, set: (value) => { deliveryDate = value; } });
  Object.defineProperty(desk, "orderSource", { get: () => orderSource, set: (value) => { orderSource = value; } });
  Object.defineProperty(desk, "designer", { get: () => designer, set: (value) => { designer = value; } });
  Object.defineProperty(desk, "designerUid", { get: () => designerUid, set: (value) => { designerUid = value ? Number(value) : null; } });
  Object.defineProperty(desk, "planner", { get: () => planner, set: (value) => { planner = value; } });
  Object.defineProperty(desk, "plannerUid", { get: () => plannerUid, set: (value) => { plannerUid = value ? Number(value) : null; } });
  Object.defineProperty(desk, "executionCompany", { get: () => executionCompany, set: (value) => { executionCompany = value; } });
  Object.defineProperty(desk, "executionCompanyOptions", { get: () => executionCompanyOptions });
  Object.defineProperty(desk, "executionCompanies", { get: () => executionCompanies });
  Object.defineProperty(desk, "vendorPickerIndex", { get: () => vendorPickerIndex });
  Object.defineProperty(desk, "paymentStatus", { get: () => paymentStatus, set: (value) => { paymentStatus = value; } });
  Object.defineProperty(desk, "status", { get: () => status, set: (value) => { status = value; } });
  Object.defineProperty(desk, "editingOrderId", { get: () => editingOrderId });
  Object.defineProperty(desk, "products", { get: () => products, set: (value) => { products = value; } });
  Object.defineProperty(desk, "detailOrder", { get: () => detailOrder, set: (value) => { detailOrder = value; } });
  Object.defineProperty(desk, "detailAttachments", { get: () => detailAttachments });
  Object.defineProperty(desk, "detailAttachmentsLoading", { get: () => detailAttachmentsLoading });
  Object.defineProperty(desk, "detailLinesLoading", { get: () => detailLinesLoading });
  Object.defineProperty(desk, "attachmentPreviewOpen", { get: () => attachmentPreviewOpen });
  Object.defineProperty(desk, "attachmentPreviewLoading", { get: () => attachmentPreviewLoading });
  Object.defineProperty(desk, "attachmentPreviewError", { get: () => attachmentPreviewError });
  Object.defineProperty(desk, "attachmentPreviewUrl", { get: () => attachmentPreviewUrl });
  Object.defineProperty(desk, "attachmentPreviewName", { get: () => attachmentPreviewName });
  Object.defineProperty(desk, "attachmentPreviewMime", { get: () => attachmentPreviewMime });
  Object.defineProperty(desk, "attachmentPreviewBlob", { get: () => attachmentPreviewBlob });
  Object.defineProperty(desk, "uploadingFiles", { get: () => uploadingFiles, set: (value) => { uploadingFiles = value; } });
  Object.defineProperty(desk, "creatorName", { get: () => creatorName });
  Object.defineProperty(desk, "newProject", { get: () => newProject, set: (value) => { newProject = value; } });
  Object.defineProperty(desk, "newOwner", { get: () => newOwner, set: (value) => { newOwner = value; } });
  Object.defineProperty(desk, "showProjectForm", { get: () => showProjectForm, set: (value) => { showProjectForm = value; } });
  Object.defineProperty(desk, "busy", { get: () => busy, set: (value) => { busy = value; } });
  Object.defineProperty(desk, "message", { get: () => message, set: (value) => { message = value; } });
  Object.defineProperty(desk, "error", { get: () => error, set: (value) => { error = value; } });
  Object.defineProperty(desk, "reimbursements", { get: () => reimbursements });
  Object.defineProperty(desk, "reviewReimbursements", { get: () => reviewReimbursements });
  Object.defineProperty(desk, "historyReimbursements", { get: () => historyReimbursements });
  Object.defineProperty(desk, "canReviewReimbursements", { get: () => canReviewReimbursements });
  Object.defineProperty(desk, "reimbursementProject", { get: () => reimbursementProject, set: (value) => { reimbursementProject = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "reimbursementPerson", { get: () => reimbursementPerson, set: (value) => { reimbursementPerson = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "reimbursementType", { get: () => reimbursementType, set: (value) => { reimbursementType = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "reimbursementStatus", { get: () => reimbursementStatus, set: (value) => { reimbursementStatus = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "reimbursementFrom", { get: () => reimbursementFrom, set: (value) => { reimbursementFrom = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "reimbursementTo", { get: () => reimbursementTo, set: (value) => { reimbursementTo = value; selectedReimbursementIds = []; } });
  Object.defineProperty(desk, "search", { get: () => search, set: (value) => { search = value; } });
  Object.defineProperty(desk, "catalogSearch", { get: () => catalogSearch, set: (value) => { catalogSearch = value; } });
  Object.defineProperty(desk, "catalogKind", { get: () => catalogKind, set: (value) => { catalogKind = value; catalogSourceId = ""; catalogCategory = ""; } });
  Object.defineProperty(desk, "catalogPage", { get: () => catalogPage });
  Object.defineProperty(desk, "catalogPageCount", { get: () => catalogPageCount });
  Object.defineProperty(desk, "catalogPageSize", { get: () => catalogPageSize });
  Object.defineProperty(desk, "pagedCatalog", { get: () => pagedCatalog });
  Object.defineProperty(desk, "catalogSourceId", { get: () => catalogSourceId, set: (value) => { catalogSourceId = value; } });
  Object.defineProperty(desk, "catalogCategory", { get: () => catalogCategory, set: (value) => { catalogCategory = value; } });
  Object.defineProperty(desk, "catalogImportPreview", { get: () => catalogImportPreview });
  Object.defineProperty(desk, "catalogImportOwner", { get: () => catalogImportOwner, set: (value) => { catalogImportOwner = value; } });
  Object.defineProperty(desk, "catalogImportLibraryName", { get: () => catalogImportLibraryName, set: (value) => { catalogImportLibraryName = value; } });
  Object.defineProperty(desk, "catalogImportTargetId", { get: () => catalogImportTargetId });
  Object.defineProperty(desk, "catalogSourceOpen", { get: () => catalogSourceOpen, set: (value) => { catalogSourceOpen = value; } });
  Object.defineProperty(desk, "catalogSourceName", { get: () => catalogSourceName, set: (value) => { catalogSourceName = value; } });
  Object.defineProperty(desk, "catalogSourceLibraryName", { get: () => catalogSourceLibraryName, set: (value) => { catalogSourceLibraryName = value; } });
  Object.defineProperty(desk, "catalogSourceFile", { get: () => catalogSourceFile });
  Object.defineProperty(desk, "catalogSourceFileError", { get: () => catalogSourceFileError });
  Object.defineProperty(desk, "reimbursementRejectOpen", { get: () => reimbursementRejectOpen, set: (value) => { reimbursementRejectOpen = value; } });
  Object.defineProperty(desk, "reimbursementRejectReason", { get: () => reimbursementRejectReason, set: (value) => { reimbursementRejectReason = value; } });
  Object.defineProperty(desk, "reimbursementRejectCount", { get: () => reimbursementRejectIds.length });
  Object.defineProperty(desk, "confirmOpen", { get: () => confirmOpen, set: (value) => { if (!value) cancelConfirm(); else confirmOpen = true; } });
  Object.defineProperty(desk, "confirmTitle", { get: () => confirmTitle });
  Object.defineProperty(desk, "confirmMessage", { get: () => confirmMessage });
  Object.defineProperty(desk, "filterCustomer", { get: () => filterCustomer, set: (value) => { filterCustomer = value; } });
  Object.defineProperty(desk, "filterProject", { get: () => filterProject, set: (value) => { filterProject = value; } });
  Object.defineProperty(desk, "filterOwner", { get: () => filterOwner, set: (value) => { filterOwner = value; } });
  Object.defineProperty(desk, "filterDesigner", { get: () => filterDesigner, set: (value) => { filterDesigner = value; } });
  Object.defineProperty(desk, "filterPlanner", { get: () => filterPlanner, set: (value) => { filterPlanner = value; } });
  Object.defineProperty(desk, "filterCreator", { get: () => filterCreator, set: (value) => { filterCreator = value; } });
  Object.defineProperty(desk, "filterPayment", { get: () => filterPayment, set: (value) => { filterPayment = value; } });
  Object.defineProperty(desk, "filterFrom", { get: () => filterFrom, set: (value) => { filterFrom = value; } });
  Object.defineProperty(desk, "filterTo", { get: () => filterTo, set: (value) => { filterTo = value; } });
  Object.defineProperty(desk, "orderSort", { get: () => orderSort, set: (value) => { orderSort = value; } });
  Object.defineProperty(desk, "orderPage", { get: () => orderPage });
  Object.defineProperty(desk, "orderPageCount", { get: () => orderPageCount });
  Object.defineProperty(desk, "orderPageSize", { get: () => orderPageSize });
  Object.defineProperty(desk, "pagedOrders", { get: () => pagedOrders });
  Object.defineProperty(desk, "showExport", { get: () => showExport, set: (value) => { showExport = value; } });
  Object.defineProperty(desk, "exportMode", { get: () => exportMode, set: (value) => { exportMode = value; } });
  Object.defineProperty(desk, "exportTitle", { get: () => exportTitle, set: (value) => { exportTitle = value; } });
  Object.defineProperty(desk, "exportContract", { get: () => exportContract, set: (value) => { exportContract = value; } });
  Object.defineProperty(desk, "exportPartyA", { get: () => exportPartyA, set: (value) => { exportPartyA = value; } });
  Object.defineProperty(desk, "exportPartyB", { get: () => exportPartyB, set: (value) => { exportPartyB = value; } });
  Object.defineProperty(desk, "exportFollowA", { get: () => exportFollowA, set: (value) => { exportFollowA = value; } });
  Object.defineProperty(desk, "exportFollowB", { get: () => exportFollowB, set: (value) => { exportFollowB = value; } });
  Object.defineProperty(desk, "exportContactPhone", { get: () => exportContactPhone, set: (value) => { exportContactPhone = value; } });
  Object.defineProperty(desk, "exportRemarkOrder", { get: () => exportRemarkOrder, set: (value) => { exportRemarkOrder = value; } });
  Object.defineProperty(desk, "exportExpand", { get: () => exportExpand, set: (value) => { exportExpand = value; } });
  Object.defineProperty(desk, "exportTotal", { get: () => exportTotal, set: (value) => { exportTotal = value; } });
  Object.defineProperty(desk, "exportSign", { get: () => exportSign, set: (value) => { exportSign = value; } });
  Object.defineProperty(desk, "showStandaloneReimbursement", { get: () => showStandaloneReimbursement, set: (value) => { showStandaloneReimbursement = value; } });
  Object.defineProperty(desk, "showCompleteOrder", { get: () => showCompleteOrder, set: (value) => { showCompleteOrder = value; } });
  Object.defineProperty(desk, "completeOrderTarget", { get: () => completeOrderTarget });
  Object.defineProperty(desk, "completeOrderFiles", { get: () => completeOrderFiles });
  Object.defineProperty(desk, "completeOrderNeedsDesign", { get: () => completeOrderNeedsDesign });
  Object.defineProperty(desk, "selectedReimbursementIds", { get: () => selectedReimbursementIds, set: (value) => { selectedReimbursementIds = value; } });
  Object.defineProperty(desk, "standaloneEmployee", { get: () => standaloneEmployee, set: (value) => { standaloneEmployee = value; } });
  Object.defineProperty(desk, "standaloneItem", { get: () => standaloneItem, set: (value) => { standaloneItem = value; } });
  Object.defineProperty(desk, "standaloneAmount", { get: () => standaloneAmount, set: (value) => { standaloneAmount = value; } });
  Object.defineProperty(desk, "standaloneDate", { get: () => standaloneDate, set: (value) => { standaloneDate = value; } });
  Object.defineProperty(desk, "standaloneOrderId", { get: () => standaloneOrderId, set: (value) => { standaloneOrderId = value; } });
  Object.defineProperty(desk, "standaloneInvoice", { get: () => standaloneInvoice, set: (value) => { standaloneInvoice = value; } });
  Object.defineProperty(desk, "standaloneNote", { get: () => standaloneNote, set: (value) => { standaloneNote = value; } });
  Object.defineProperty(desk, "selectedOrderIds", { get: () => selectedOrderIds, set: (value) => { selectedOrderIds = value; } });
  Object.defineProperty(desk, "bulkMode", { get: () => bulkMode });
  Object.defineProperty(desk, "bulkOrderIds", { get: () => bulkOrderIds });
  Object.defineProperty(desk, "bulkRunning", { get: () => bulkRunning });
  Object.defineProperty(desk, "bulkProgress", { get: () => bulkProgress });
  Object.defineProperty(desk, "bulkResult", { get: () => bulkResult });
  Object.defineProperty(desk, "selectedColumns", { get: () => selectedColumns, set: (value) => { selectedColumns = value; } });
  Object.defineProperty(desk, "visibleOrderColumns", { get: () => visibleOrderColumns });
  desk.orderColumnOptions = orderColumnOptions;
  Object.defineProperty(desk, "filteredProjects", { get: () => filteredProjects });
  Object.defineProperty(desk, "visibleCatalog", { get: () => visibleCatalog });
  Object.defineProperty(desk, "catalogCategories", { get: () => catalogCategories });
  Object.defineProperty(desk, "selectedCustomer", { get: () => selectedCustomer });
  Object.defineProperty(desk, "selectedProject", { get: () => selectedProject });
  Object.defineProperty(desk, "filteredOrders", { get: () => filteredOrders });
  Object.defineProperty(desk, "customerStats", { get: () => customerStats });
  Object.defineProperty(desk, "allFilteredSelected", { get: () => allFilteredSelected });
  Object.defineProperty(desk, "totalQuote", { get: () => totalQuote });
  Object.defineProperty(desk, "totalCost", { get: () => totalCost });
  Object.defineProperty(desk, "totalAdvance", { get: () => totalAdvance });
  Object.defineProperty(desk, "totalUnpaid", { get: () => totalUnpaid });
  Object.defineProperty(desk, "owners", { get: () => owners });
  Object.defineProperty(desk, "designers", { get: () => designers });
  Object.defineProperty(desk, "planners", { get: () => planners });
  Object.defineProperty(desk, "reimbursementPeople", { get: () => reimbursementPeople });
  Object.defineProperty(desk, "reimbursementStats", { get: () => reimbursementStats });
  Object.defineProperty(desk, "reimbursementRows", { get: () => reimbursementRows });
  Object.defineProperty(desk, "reimbursementRefreshVersion", { get: () => reimbursementRefreshVersion });
  Object.defineProperty(desk, "reimbursementPaymentSummary", { get: () => reimbursementPaymentSummary });
  Object.defineProperty(desk, "selectedApprovableCount", { get: () => selectedApprovableCount });
  Object.defineProperty(desk, "selectedApprovableTargets", { get: () => selectedApprovableTargets });
  Object.defineProperty(desk, "selectedRejectableCount", { get: () => selectedRejectableCount });
  Object.defineProperty(desk, "reimbursementVouchers", { get: () => reimbursementVouchers });
  Object.defineProperty(desk, "historyRows", { get: () => historyRows });
  Object.defineProperty(desk, "historyStats", { get: () => historyStats });
  Object.defineProperty(desk, "historyByPerson", { get: () => historyByPerson });
  Object.defineProperty(desk, "historyPeople", { get: () => historyPeople });
  Object.defineProperty(desk, "historyPage", { get: () => historyPage });
  Object.defineProperty(desk, "historyPageCount", { get: () => historyPageCount });
  Object.defineProperty(desk, "pagedHistoryRows", { get: () => pagedHistoryRows });
  Object.defineProperty(desk, "historyProject", { get: () => historyProject, set: (value) => { historyProject = value; } });
  Object.defineProperty(desk, "historyPerson", { get: () => historyPerson, set: (value) => { historyPerson = value; } });
  Object.defineProperty(desk, "historyFrom", { get: () => historyFrom, set: (value) => { historyFrom = value; } });
  Object.defineProperty(desk, "historyTo", { get: () => historyTo, set: (value) => { historyTo = value; } });
  Object.defineProperty(desk, "historySearch", { get: () => historySearch, set: (value) => { historySearch = value; } });
  Object.defineProperty(desk, "creators", { get: () => creators });
  desk.money = money;
  desk.notify = notify;
  desk.navigate = navigate;
  desk.setOrderPage = setOrderPage;
  desk.setCatalogPage = setCatalogPage;
  desk.setWorkMode = setWorkMode;
  desk.refresh = refresh;
  desk.markReimbursement = markReimbursement;
  desk.openStandaloneReimbursement = openStandaloneReimbursement;
  desk.exportReimbursements = exportReimbursements;
  desk.resetHistoryFilters = resetHistoryFilters;
  desk.setHistoryPage = setHistoryPage;
  desk.exportHistory = exportHistory;
  desk.batchMarkReimbursed = batchMarkReimbursed;
  desk.selectEmployeePayments = selectEmployeePayments;
  desk.markEmployeeReimbursed = markEmployeeReimbursed;
  desk.exportPaymentSummary = exportPaymentSummary;
  desk.batchAdvanceReimbursements = batchAdvanceReimbursements;
  desk.batchRejectReimbursements = batchRejectReimbursements;
  desk.rejectReimbursement = rejectReimbursement;
  desk.generateReimbursementVoucher = generateReimbursementVoucher;
  desk.archiveReimbursementVoucher = archiveReimbursementVoucher;
  desk.reuploadReimbursement = reuploadReimbursement;
  desk.resetReimbursementFilters = resetReimbursementFilters;
  desk.toggleReimbursement = toggleReimbursement;
  desk.deleteReimbursement = deleteReimbursement;
  desk.submitStandaloneReimbursement = submitStandaloneReimbursement;
  desk.onStandaloneInvoiceChange = onStandaloneInvoiceChange;
  desk.submitOrder = submitOrder;
  desk.submitProject = submitProject;
  desk.deleteProject = deleteProject;
  desk.deleteCatalogItem = deleteCatalogItem;
  desk.deleteCatalogSource = deleteCatalogSource;
  desk.deleteOrderAttachment = deleteOrderAttachment;
  desk.canDeleteOrderAttachment = canDeleteOrderAttachment;
  desk.setExecutionCompanies = setExecutionCompanies;
  desk.supplierOptions = supplierOptions;
  desk.applySupplierOption = applySupplierOption;
  desk.openVendorPicker = openVendorPicker;
  desk.closeVendorPicker = closeVendorPicker;
  desk.costMatches = costMatches;
  desk.togglePaymentStatus = togglePaymentStatus;
  desk.setCatalogSourceFile = setCatalogSourceFile;
  desk.updateQuoteCustomer = updateQuoteCustomer;
  desk.openCatalogSourceForm = openCatalogSourceForm;
  desk.submitCatalogSourceForm = submitCatalogSourceForm;
  desk.beginCatalogReupload = beginCatalogReupload;
  desk.onCatalogReuploadChange = onCatalogReuploadChange;
  desk.confirmCatalogImport = confirmCatalogImport;
  desk.cancelCatalogImport = cancelCatalogImport;
  desk.confirmRejectReimbursements = confirmRejectReimbursements;
  desk.runConfirm = runConfirm;
  desk.requestConfirm = requestConfirm;
  desk.toggleOrder = toggleOrder;
  desk.toggleFilteredOrders = toggleFilteredOrders;
  desk.openExport = openExport;
  desk.setBulkMode = setBulkMode;
  desk.toggleBulkOrder = toggleBulkOrder;
  desk.toggleBulkPage = toggleBulkPage;
  desk.runBulkOrders = runBulkOrders;
  desk.downloadExport = downloadExport;
  desk.copyExportTable = copyExportTable;
  desk.toggleColumn = toggleColumn;
  desk.toggleOrderColumn = toggleOrderColumn;
  desk.resetOrderFilters = resetOrderFilters;
  desk.onFilterCustomerChange = onFilterCustomerChange;
  desk.deleteOrder = deleteOrder;
  desk.canCompleteOrder = canCompleteOrder;
  desk.openCompleteOrder = openCompleteOrder;
  desk.onCompleteOrderFilesChange = onCompleteOrderFilesChange;
  desk.removeCompleteOrderFile = removeCompleteOrderFile;
  desk.submitCompleteOrder = submitCompleteOrder;
  desk.openDetail = openDetail;
  desk.removeNoteFile = removeNoteFile;
  desk.onNoteFilesChange = onNoteFilesChange;
  desk.attachmentUrl = attachmentUrl;
  desk.reimbursementAttachmentUrl = reimbursementAttachmentUrl;
  desk.openAttachmentPreview = openAttachmentPreview;
  desk.openLocalAttachmentPreview = openLocalAttachmentPreview;
  desk.closeAttachmentPreview = closeAttachmentPreview;
  desk.formatFileSize = formatFileSize;
  desk.editOrder = editOrder;
  desk.startNewOrder = startNewOrder;
  desk.addProduct = addProduct;
  desk.removeProduct = removeProduct;
  desk.setProductAdvance = setProductAdvance;
  desk.setProductAdvanceScope = setProductAdvanceScope;
  desk.addExtraCost = addExtraCost;
  desk.removeExtraCost = removeExtraCost;
  desk.updateExtraCost = updateExtraCost;
  desk.updateProduct = updateProduct;
  desk.quoteOptions = quoteOptions;
  desk.applyProductCatalog = applyProductCatalog;
  desk.matchProductCatalog = matchProductCatalog;
  desk.markOrderDirty = markOrderDirty;
  desk.onCustomerChange = onCustomerChange;
  desk.exportColumns = exportColumns;
  return desk;
}
