// Repintado completo de la interfaz tras cualquier cambio de datos.
import { reconcileThreshold } from "../core/reconcile.js";
import { refreshDerivedAssets, renderAccountSelect } from "../data/portfolio.js";
import { renderAssets, renderMaturities, renderTransferForm } from "../pages/assets.js";
import { renderBudgetTable, renderBudgets } from "../pages/budget.js";
import { renderCategoryList } from "../pages/categories.js";
import { renderCategorySummary, renderFreshness, renderInvestmentInsight, renderPatrimonyRank, renderReturnRank, renderSummary } from "../pages/dashboard.js";
import { renderGoals } from "../pages/goals.js";
import { renderMovementFilters, renderMovements } from "../pages/movements.js";
import { renderReconcile, renderReconcileAccounts } from "../pages/reconcile.js";
import { renderRecurring, updateRecurringCategories } from "../pages/recurring.js";
import { renderDataSize } from "../pages/settings.js";
import { renderSplit } from "../pages/split.js";
import { drawNetWorthChart, renderCharts } from "./charts.js";
import { el } from "./dom.js";
import { currentPage } from "./navigation.js";
import { syncDashboardPeriod } from "./period.js";

export function renderAll(){
 refreshDerivedAssets();renderTransferForm();
 renderCategoryList();updateRecurringCategories();renderMovementFilters();renderAccountSelect("rAccount","rAccountWrap");
 renderSummary();renderMovements();renderRecurring();renderAssets();renderCategorySummary();renderPatrimonyRank();renderReturnRank();renderInvestmentInsight();renderBudgets();renderBudgetTable();renderFreshness();renderDataSize();syncDashboardPeriod();
 renderMaturities();renderGoals();renderSplit();renderReconcileAccounts();if(currentPage==="reconcile")renderReconcile();el("reconcileThreshold").value=String(reconcileThreshold()).replace(".",",");
 if(el("page-dashboard").classList.contains("active"))renderCharts();
 if(el("page-assets").classList.contains("active"))drawNetWorthChart();
}
