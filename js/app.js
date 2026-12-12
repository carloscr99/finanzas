// Mis Finanzas: arranque. Cada apartado vive en su módulo (js/pages/, js/ui/, js/data/);
// aquí solo se enganchan en el mismo orden de siempre.
import { initAuth } from "./auth.js";
import { initPersistence } from "./data/persistence.js";
import { usingMock } from "./firebase.js";
import { initAssets } from "./pages/assets.js";
import { initBudget } from "./pages/budget.js";
import { initCategories } from "./pages/categories.js";
import { initDashboard } from "./pages/dashboard.js";
import { initGoals } from "./pages/goals.js";
import { initMovements } from "./pages/movements.js";
import { initReconcile } from "./pages/reconcile.js";
import { initRecurring } from "./pages/recurring.js";
import { initSettings } from "./pages/settings.js";
import { initCharts } from "./ui/charts.js";
import { initNavigation } from "./ui/navigation.js";
import { initPeriod } from "./ui/period.js";
import { initPush } from "./ui/push.js";
import { initQuickSheet } from "./ui/quick-sheet.js";

initAuth();
initNavigation();
initRecurring();
initPeriod();
initCategories();
initAssets();
initBudget();
initMovements();
initSettings();
initPush();
initGoals();
initReconcile();
initDashboard();
initQuickSheet();
initCharts();
initPersistence();
// Service worker: cachea la app (HTML, iconos y librerías de CDN) para abrir al instante y sin conexión cuando está instalada.
if(!usingMock&&"serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost"))navigator.serviceWorker.register("./sw.js").catch(err=>console.warn("Service worker no registrado",err));
