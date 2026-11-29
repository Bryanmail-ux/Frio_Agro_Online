'use strict';

function goHome() {
 loadVersion++;
 $('dashboard').hidden = false;
 $('account-view').hidden = true;
 $('module-view').hidden = true;
 $('editor').hidden = true;
 $('new').hidden = true;
 $('notice').replaceChildren();
 current = '';
 setSidebarActive('');
}

function openModule(resource, exportFormat = '') {
 load(resource, undefined, exportFormat).catch(e => notice(e.message, true));
}

function areaForUser(account) {
 if (!account) return '';
 if (account.area) return account.area;
 if (account.is_superuser) return 'Administración';
 const areas = {
  gerencia: 'Administración',
  gerente: 'Administración',
  finanzas: 'Finanzas',
  bodega: 'Inventario',
  'supervisor de obra': 'Obras',
  supervisor: 'Obras',
  obras: 'Obras'
 };
 return areas[String(account.rol || '').trim().toLowerCase()] || '';
}

function closeUserMenu() {
 const panel = $('user-menu-panel');
 const toggle = $('user-menu-toggle');
 if (!panel || !toggle) return;
 panel.hidden = true;
 toggle.setAttribute('aria-expanded', 'false');
}

async function openAccount() {
 if (!user) return;
 const version = ++loadVersion;
 current = 'account';
 closeUserMenu();
 $('dashboard').hidden = true;
 $('account-view').hidden = false;
 $('module-view').hidden = true;
 $('editor').hidden = true;
 $('new').hidden = true;
 setSidebarActive('account');

 const username = String(user.username || '');
 const fullName = String(user.name || '').trim() || username;
 const initials = fullName.split(/\s+/).slice(0, 2)
  .map(part => part.charAt(0)).join('').toLocaleUpperCase('es-CL') || 'U';
 $('account-avatar').textContent = initials;
 $('account-name').textContent = fullName;
 $('account-username').textContent = username;
 $('account-area').textContent = areaForUser(user) || 'No asignada';

 if (!user.last_login) {
  $('account-last-login').textContent = 'Sin registro';
 } else {
  const lastLogin = new Date(user.last_login);
  $('account-last-login').textContent = Number.isNaN(lastLogin.getTime())
   ? 'Fecha no disponible'
   : lastLogin.toLocaleString('es-CL');
 }

 const summary = $('account-summary');
 summary.replaceChildren(node('p', 'Cargando resumen...', 'text-muted'));
 try {
  const data = await api('account-summary/');
  if (version !== loadVersion || current !== 'account') return;
  if (!data || !Array.isArray(data.metrics)) {
   throw new Error('La respuesta del resumen de cuenta no contiene datos válidos.');
  }
  if (data.area) $('account-area').textContent = data.area;
  summary.replaceChildren();
  if (!data.metrics.length) {
   summary.append(node(
    'p',
    'No hay un resumen disponible para el área asignada.',
    'text-muted account-summary-empty'
   ));
   return;
  }
  data.metrics.forEach(metric => {
   if (
    !metric || typeof metric.label !== 'string'
   ) {
    throw new Error('El resumen de cuenta contiene una métrica no válida.');
   }
   const value = Number(metric.value);
   if (
    !Number.isFinite(value) || value < 0
   ) {
    throw new Error('El resumen de cuenta contiene una métrica no válida.');
   }
   const card = node('article', undefined, 'card account-metric-card');
   card.append(
    node('span', metric.label, 'account-metric-label'),
    node('strong', value.toLocaleString('es-CL'), 'account-metric-value')
   );
   summary.append(card);
  });
 } catch (error) {
  if (version === loadVersion && current === 'account') {
   summary.replaceChildren(node('p', error.message, 'alert alert-danger'));
  }
 }
}

function svgElement(name, attributes = {}) {
 const element = document.createElementNS('http://www.w3.org/2000/svg', name);
 Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
 return element;
}

function chartEmptyState(svg, message) {
 const label = svgElement('text', {
  x: 360,
  y: 112,
  'text-anchor': 'middle',
  fill: '#64748b',
  'font-size': 14
 });
 label.textContent = message;
 svg.append(label);
 return svg;
}

function dashboardNumber(value) {
 const number = Number(value || 0);
 return Number.isFinite(number) && number > 0 ? number : 0;
}

function dashboardMoney(value) {
 const amount = Number(value || 0);
 return `$${(Number.isFinite(amount) ? amount : 0).toLocaleString('es-CL', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
 })}`;
}

function renderMovementChart(days) {
 const width = 720, height = 220, padding = 24;
 const entries = Array.isArray(days) ? days : [];
 const svg = svgElement('svg', {
  viewBox: `0 0 ${width} ${height}`,
  role: 'img',
  'aria-label': 'Movimientos de inventario por día durante los últimos 30 días'
 });
 const values = entries.map(day =>
  dashboardNumber(day && day.ingresos) + dashboardNumber(day && day.salidas)
 );
 if (!values.some(value => value > 0)) {
  return chartEmptyState(svg, 'Sin movimientos registrados en este período.');
 }
 const max = Math.max(...values, 1);
 const coordinates = values.map((value, index) => {
  const x = padding + (index * (width - 2 * padding)) / Math.max(values.length - 1, 1);
  const y = height - padding - (value / max) * (height - 2 * padding);
  return { x, y };
 });
 svg.append(svgElement('line', {
  x1: padding, y1: height - padding, x2: width - padding, y2: height - padding,
  stroke: '#cbd5e1', 'stroke-width': 1
 }));
 for (let index = 1; index <= 2; index++) {
  const y = padding + (index * (height - 2 * padding)) / 3;
  svg.append(svgElement('line', {
   x1: padding, y1: y, x2: width - padding, y2: y,
   stroke: '#e2e8f0', 'stroke-width': 1
  }));
 }
 svg.append(svgElement('polyline', {
  points: coordinates.map(point => `${point.x},${point.y}`).join(' '),
  fill: 'none',
  stroke: '#2563EB',
  'stroke-width': 3,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round'
 }));
 coordinates.forEach(point => svg.append(svgElement('circle', {
 cx: point.x, cy: point.y, r: 2.5, fill: '#1E3A8A'
 })));
 [0, values.length - 1].forEach(index => {
  if (index < 0 || !entries[index] || !entries[index].fecha) return;
  const label = svgElement('text', {
   x: coordinates[index].x,
   y: height - 4,
   'text-anchor': index === 0 ? 'start' : 'end',
   fill: '#64748b',
   'font-size': 11
  });
  label.textContent = String(entries[index].fecha).slice(5);
  svg.append(label);
 });
 return svg;
}

function renderIncomeOutcomeChart(days) {
 const width = 720, height = 220, padding = 24;
 const movementDays = Array.isArray(days) ? days : [];
 const svg = svgElement('svg', {
  viewBox: `0 0 ${width} ${height}`,
  role: 'img',
  'aria-label': 'Comparación de ingresos y salidas de inventario en los últimos 30 días'
 });
 const totals = movementDays.reduce((result, day) => ({
  ingresos: result.ingresos + dashboardNumber(day && day.ingresos),
  salidas: result.salidas + dashboardNumber(day && day.salidas)
 }), { ingresos: 0, salidas: 0 });
 if (!totals.ingresos && !totals.salidas) {
  return chartEmptyState(svg, 'Sin ingresos ni salidas registrados en este período.');
 }
 const max = Math.max(totals.ingresos, totals.salidas, 1);
 const chartHeight = height - 2 * padding;
 const entries = [
  { label: 'Ingresos', value: totals.ingresos, color: '#2563EB', x: width * .32 },
  { label: 'Salidas', value: totals.salidas, color: '#38BDF8', x: width * .58 }
 ];
 entries.forEach(entry => {
  const barHeight = (entry.value / max) * chartHeight;
  const bar = svgElement('rect', {
   x: entry.x, y: height - padding - barHeight, width: 96, height: barHeight,
   rx: 8, fill: entry.color
  });
  svg.append(bar);
  const label = svgElement('text', {
   x: entry.x + 48, y: height - 4, 'text-anchor': 'middle', fill: '#334155',
   'font-size': 14
  });
  label.textContent = `${entry.label}: ${entry.value}`;
  svg.append(label);
 });
 return svg;
}

function renderAreaActivityChart(areas) {
 const width = 720, height = 220, padding = 24;
 const entries = Array.isArray(areas) ? areas : [];
 const activityCount = entry => dashboardNumber(
  entry && (entry.count !== undefined ? entry.count : entry.cantidad)
 );
 const svg = svgElement('svg', {
  viewBox: `0 0 ${width} ${height}`,
  role: 'img',
  'aria-label': 'Actividad auditada por área durante los últimos 30 días'
 });
 if (!entries.some(entry => activityCount(entry) > 0)) {
  return chartEmptyState(svg, 'Sin actividad registrada en este período.');
 }
 const colors = ['#2563EB', '#38BDF8', '#1E3A8A', '#60A5FA'];
 const max = Math.max(...entries.map(activityCount), 1);
 const chartHeight = height - 2 * padding;
 const slotWidth = (width - 2 * padding) / entries.length;
 const barWidth = Math.min(88, slotWidth * .6);
 const baseline = height - padding;
 entries.forEach((entry, index) => {
  const value = activityCount(entry);
  const barHeight = (value / max) * chartHeight;
  const x = padding + slotWidth * index + (slotWidth - barWidth) / 2;
  const bar = svgElement('rect', {
   x, y: baseline - barHeight, width: barWidth, height: barHeight,
   rx: 6, fill: colors[index % colors.length]
  });
  const title = svgElement('title');
  title.textContent = `${String(entry.area || 'Área')}: ${value}`;
  bar.append(title);
  svg.append(bar);
  const label = svgElement('text', {
   x: x + barWidth / 2, y: height - 4,
   'text-anchor': 'middle', fill: '#475569', 'font-size': 11
  });
  label.textContent = String(entry.area || 'Área');
  svg.append(label);
 });
 return svg;
}

function renderMonthlyAmountChart(months, emptyMessage, ariaLabel) {
 const width = 720, height = 220, padding = 24;
 const entries = Array.isArray(months) ? months.map(month => ({
  month: String((month && month.mes) || ''),
  value: dashboardNumber(month && month.total)
 })) : [];
 const svg = svgElement('svg', {
  viewBox: `0 0 ${width} ${height}`,
  role: 'img',
  'aria-label': ariaLabel
 });
 const max = Math.max(...entries.map(entry => entry.value), 1);
 if (!entries.some(entry => entry.value > 0)) {
  return chartEmptyState(svg, emptyMessage);
 }

 const baseline = height - padding;
 const chartHeight = height - 2 * padding;
 const slotWidth = (width - 2 * padding) / entries.length;
 const barWidth = Math.min(34, slotWidth * .66);
 svg.append(svgElement('line', {
  x1: padding, y1: baseline, x2: width - padding, y2: baseline,
  stroke: '#cbd5e1', 'stroke-width': 1
 }));
 entries.forEach((entry, index) => {
  const barHeight = (entry.value / max) * chartHeight;
  const x = padding + slotWidth * index + (slotWidth - barWidth) / 2;
  const bar = svgElement('rect', {
   x, y: baseline - barHeight, width: barWidth, height: barHeight,
   rx: 4, fill: '#2563EB'
  });
  const title = svgElement('title');
  title.textContent = `${entry.month}: ${dashboardMoney(entry.value)}`;
  bar.append(title);
  svg.append(bar);
  const label = svgElement('text', {
   x: x + barWidth / 2, y: height - 4,
   'text-anchor': 'middle', fill: '#64748b', 'font-size': 10
  });
  label.textContent = entry.month.slice(5) || String(index + 1);
  svg.append(label);
 });
 return svg;
}

async function renderManagementDashboard() {
 const section = $('manager-dashboard');
 section.replaceChildren();
 try {
  const dashboard = await api('dashboard/');
  if (
   !dashboard || typeof dashboard !== 'object' ||
   !dashboard.kpis || typeof dashboard.kpis !== 'object' ||
   !Array.isArray(dashboard.movimientos_30_dias) ||
   !Array.isArray(dashboard.ventas_por_mes) ||
   !Array.isArray(dashboard.compras_por_mes) ||
   !Array.isArray(dashboard.actividad_por_area) ||
   !Array.isArray(dashboard.actividades_kardex)
  ) {
   throw new Error('La respuesta del dashboard no contiene datos válidos.');
  }
  const kpis = dashboard.kpis;
  const metrics = [
   ['Total artículos', dashboardNumber(kpis.total_articulos), 'bi-box-seam'],
   ['Total clientes', dashboardNumber(kpis.clientes_registrados), 'bi-people'],
   ['Total proveedores', dashboardNumber(kpis.proveedores_registrados), 'bi-truck'],
   ['Total obras', dashboardNumber(kpis.total_obras), 'bi-building'],
   ['Movimientos de inventario', dashboardNumber(kpis.total_movimientos), 'bi-arrow-left-right'],
   ['Total facturas', dashboardNumber(kpis.total_facturas), 'bi-receipt'],
   ['Stock crítico', dashboardNumber(kpis.stock_critico), 'bi-exclamation-triangle'],
   ['Ingresos mes', dashboardNumber(kpis.ingresos_mes), 'bi-box-arrow-in-down'],
   ['Salidas mes', dashboardNumber(kpis.salidas_mes), 'bi-box-arrow-up'],
   ['Obras activas', dashboardNumber(kpis.obras_activas), 'bi-building'],
   ['Solicitudes pendientes', dashboardNumber(kpis.solicitudes_pendientes), 'bi-clipboard-check']
  ];
  const cards = node('div', undefined, 'manager-kpi-grid');
  metrics.forEach(([label, value, icon]) => {
   const card = node('article', undefined, 'card manager-kpi-card');
   const glyph = node('i', undefined, `bi ${icon}`);
   glyph.setAttribute('aria-hidden', 'true');
   card.append(glyph, node('span', label), node('strong', String(value)));
   cards.append(card);
  });

  const charts = node('div', undefined, 'manager-chart-grid');
  const movementCard = node('section', undefined, 'card manager-chart-card');
  movementCard.append(node('h2', 'Movimientos últimos 30 días', 'h5'));
  movementCard.append(renderMovementChart(dashboard.movimientos_30_dias));
  const comparisonCard = node('section', undefined, 'card manager-chart-card');
  comparisonCard.append(node('h2', 'Ingresos vs salidas (30 días)', 'h5'));
  comparisonCard.append(renderIncomeOutcomeChart(dashboard.movimientos_30_dias));
  const salesCard = node('section', undefined, 'card manager-chart-card');
  salesCard.append(node('h2', 'Ventas por mes', 'h5'));
  salesCard.append(renderMonthlyAmountChart(
   dashboard.ventas_por_mes,
   'Sin ventas registradas en los últimos 12 meses.',
   'Ventas totales por mes durante los últimos 12 meses'
  ));
  const purchasesCard = node('section', undefined, 'card manager-chart-card manager-chart-card-wide');
  purchasesCard.append(node('h2', 'Compras por mes', 'h5'));
  purchasesCard.append(renderMonthlyAmountChart(
   dashboard.compras_por_mes,
   'Sin compras registradas en los últimos 12 meses.',
   'Compras totales por mes durante los últimos 12 meses'
  ));
  const areaActivityCard = node('section', undefined, 'card manager-chart-card');
  areaActivityCard.append(node('h2', 'Actividad por área (30 días)', 'h5'));
  areaActivityCard.append(renderAreaActivityChart(dashboard.actividad_por_area));
  charts.append(movementCard, comparisonCard, areaActivityCard, salesCard, purchasesCard);

  const activityCard = node('section', undefined, 'card manager-activity-card');
  activityCard.append(node('h2', 'Últimas actividades Kardex', 'h5'));
  const activities = dashboard.actividades_kardex;
  if (!activities.length) {
   activityCard.append(node('p', 'No hay movimientos registrados.', 'text-muted mb-0'));
  } else {
   const list = node('ul', undefined, 'manager-activity-list');
   activities.forEach(activity => {
    const row = node('li');
    const title = `${activity.tipo} — ${activity.articulo || 'Artículo'} (${activity.cantidad || 0} ${activity.unidad || ''})`;
    row.append(node('strong', title), node('span', activity.obra || activity.responsable));
    list.append(row);
   });
   activityCard.append(list);
  }
  const executiveSummary = node('section', undefined, 'card manager-executive-summary');
  executiveSummary.append(
   node('h2', 'Resumen ejecutivo', 'h5'),
   node(
    'p',
    `${dashboardNumber(kpis.obras_activas)} obras activas · ` +
    `${dashboardNumber(kpis.solicitudes_pendientes)} solicitudes pendientes · ` +
    `${dashboardNumber(kpis.stock_critico)} artículos bajo stock mínimo`,
    'mb-0'
   )
  );
  section.append(executiveSummary, cards, charts, activityCard);
 } catch (error) {
  section.replaceChildren(node('p', error.message, 'alert alert-danger'));
  notify(error.message, 'error');
 }
}

async function renderAreaDashboard() {
 const section = $('area-dashboard');
 const version = loadVersion;
 const userId = user && user.id;
 section.hidden = false;
 section.replaceChildren(node('p', 'Cargando resumen del área...', 'text-muted'));
 try {
  const data = await api('account-summary/');
  if (
   version !== loadVersion || current !== '' ||
   !user || user.id !== userId
  ) return;
  if (!data || !Array.isArray(data.metrics)) {
   throw new Error('La respuesta del resumen del área no contiene datos válidos.');
  }
  const title = data.area
   ? `Resumen ejecutivo · ${data.area}`
   : 'Resumen ejecutivo';
  const heading = node('h2', title, 'h4 area-dashboard-title');
  section.replaceChildren(heading);
  if (!data.metrics.length) {
   section.append(node(
    'p',
    'No hay indicadores disponibles para el área asignada.',
    'text-muted mb-0'
   ));
   return;
  }
  const cards = node('div', undefined, 'manager-kpi-grid');
  data.metrics.forEach(metric => {
   if (!metric || typeof metric.label !== 'string') {
    throw new Error('El resumen del área contiene un indicador no válido.');
   }
   const value = Number(metric.value);
   if (!Number.isFinite(value) || value < 0) {
    throw new Error('El resumen del área contiene un indicador no válido.');
   }
   const card = node('article', undefined, 'card manager-kpi-card');
   card.append(
    node('span', metric.label),
    node('strong', value.toLocaleString('es-CL'))
   );
   cards.append(card);
  });
  section.append(cards);
 } catch (error) {
  if (
   version === loadVersion && current === '' &&
   user && user.id === userId
  ) {
   section.replaceChildren(node('p', error.message, 'alert alert-danger'));
  }
 }
}

async function refreshAlerts() {
 if (!user) return;
 const badge = $('alert-count');
 const groupsNode = $('alert-groups');
 try {
  const response = await api('alertas/');
  badge.textContent = response.count > 99 ? '99+' : String(response.count);
  badge.hidden = response.count === 0;
  groupsNode.replaceChildren();
  if (!response.groups.length) {
   groupsNode.append(node('p', 'No hay alertas pendientes.', 'text-muted mb-0'));
   return;
  }
  response.groups.forEach(group => {
   const section = node('section', undefined, 'alert-group');
   const heading = node('h3', undefined, 'h6');
   heading.append(node('span', group.mensaje), node('span', String(group.count), 'badge bg-danger ms-2'));
   section.append(heading);
   const list = node('ul');
   group.items.forEach(item => list.append(node('li', item.nombre)));
   section.append(list);
   const button = node('button', 'Ver registros', 'btn btn-sm btn-outline-primary');
   button.type = 'button';
   button.onclick = () => {
    $('alerts-panel').hidden = true;
    $('alerts-toggle').setAttribute('aria-expanded', 'false');
    load(group.resource, group.filters).catch(error => notice(error.message, true));
   };
   section.append(button);
   groupsNode.append(section);
  });
 } catch (error) {
  groupsNode.replaceChildren(node('p', error.message, 'text-danger mb-0'));
  notify(error.message, 'error');
 }
}

function action(resource, label, cls = 'btn-outline-success', create = false) {
 const button = node('button', label, `btn ${cls}`);
 button.type = 'button';
 const icons = {
  trabajadores: 'bi-people',
  clientes: 'bi-person-vcard',
  proveedores: 'bi-truck',
  facturas: 'bi-receipt',
  kardex: 'bi-clock-history',
  obras: 'bi-building',
  presupuestos: 'bi-file-earmark-text',
  solicitudes: 'bi-clipboard-check',
  articulos: 'bi-box-seam',
  ingresos: 'bi-box-arrow-in-down',
  salidas: 'bi-box-arrow-up'
 };
 if (icons[resource]) {
  const icon = node('i', undefined, `bi ${icons[resource]} me-2`);
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon);
 }
 button.onclick = async () => {
  try {
   await load(resource);
   if (create && current === resource && metadata.can_write) {
    showForm(metadata.fields);
   }
  } catch (e) {
   notice(e.message, true);
  }
 };
 return button;
}

function roleCard(title, description, feature, cls, buttons) {
 const card = node('section', undefined, `card role-card ${cls}`);
 card.append(node('h2', title), node('hr'), node('p', description, 'role-description'), node('p', feature, 'role-feature'));
 const actions = node('div', undefined, 'role-actions');
 buttons.forEach(b => actions.append(b));
 card.append(actions);
 return card;
}

function renderSession() {
 $('login-panel').hidden = !!user;
 $('workspace').hidden = !user;
 $('logout').hidden = !user;
 $('identity').textContent = user
  ? String(user.name || '').trim() || user.username || ''
  : '';
 const displayName = user
  ? String(user.name || '').trim() || user.username || ''
  : '';
 $('user-avatar').textContent = displayName.split(/\s+/).slice(0, 2)
  .map(part => part.charAt(0)).join('').toLocaleUpperCase('es-CL') || 'U';
 $('user-menu').hidden = !user;
 $('user-menu-panel').hidden = true;
 $('user-menu-toggle').setAttribute('aria-expanded', 'false');
 $('editor').hidden = true;
 $('records').replaceChildren();
 $('account-view').hidden = true;
 $('new').hidden = true;
 $('new').textContent = 'Nuevo registro';
 $('new').className = 'btn btn-success';
 $('new').onclick = () => { if (metadata) showForm(metadata.fields); };
 $('modules').replaceChildren();
 $('role-cards').replaceChildren();
 $('warehouse-actions').replaceChildren();
 $('additional-actions').replaceChildren();
 $('additional-modules').hidden = true;
 $('additional-modules').open = false;
 $('alerts-menu').hidden = !user;
 $('alerts-panel').hidden = true;
 $('manager-dashboard').hidden = true;
 $('manager-dashboard').replaceChildren();
 $('area-dashboard').hidden = true;
 $('area-dashboard').replaceChildren();
 $('account-summary').replaceChildren();
 $('welcome-details').textContent = '';
 $('welcome-details').hidden = true;
 const sidebarToggle = $('sidebar-toggle'), appShell = $('app-shell'), sidebarBackdrop = $('sidebar-backdrop');
 if (isMobileSidebar()) closeMobileSidebar();
 if (sidebarToggle) sidebarToggle.hidden = !user;
 if (appShell) appShell.classList.remove('mobile-open');
 if (sidebarBackdrop) sidebarBackdrop.hidden = true;

 if (!user) return;
 setupSidebar();

 const userRole = (user.rol || '').toLowerCase();
 const can = roles => user.is_superuser || roles.some(r => userRole.includes(r.toLowerCase()));
 const fullName = (user.name || '').trim();
 $('welcome').textContent = `Bienvenido, ${fullName || user.username || ''}`;
 const area = areaForUser(user);
 $('welcome-details').textContent = area ? `Área: ${area}` : '';
 $('welcome-details').hidden = !area;

 if (can(['gerencia'])) {
  $('manager-dashboard').hidden = false;
  $('role-cards').append(roleCard('Administración y Gerencia', 'Módulo de gestión de personal', 'Agregar nuevos trabajadores y supervisar movimientos', 'management-card', [
   dashboardAction(),
   action('trabajadores', 'Usuarios', 'btn-primary'),
   action('kardex', 'Ver Kardex', 'btn-kardex'),
   action('obras', 'Obras y Proyectos', 'btn-outline-primary'),
   action('presupuestos', 'Presupuestos', 'btn-outline-secondary'),
   reportCenterAction()
  ]));
 }

 const financeButtons = () => [
  action('proveedores', 'Gestión de Proveedores', 'btn-warning'),
  action('clientes', 'Administración de Clientes', 'btn-outline-warning'),
  action('facturas', 'Facturas de Compra', 'btn-outline-warning'),
  action('precios', 'Precios e historial', 'btn-outline-warning'),
  action('presupuestos-venta', 'Presupuestos de Venta', 'btn-outline-secondary'),
  action('detalles-presupuesto', 'Artículos de Presupuestos', 'btn-outline-secondary'),
  action('documentos-venta', 'Pagos y documentos', 'btn-outline-primary'),
  action('notas-credito', 'Notas de Crédito', 'btn-outline-primary'),
  action('presupuestos', 'Presupuestos de Obra', 'btn-outline-secondary'),
  reportCenterAction()
 ];

 if (can(['finanzas']) && !can(['gerencia'])) {
  $('role-cards').append(roleCard('Administrativo y Finanzas', 'Módulo de gestión comercial', 'Administrar clientes, proveedores, presupuestos, documentos y pagos', 'finance-card', financeButtons()));
 } else if (can(['gerencia'])) {
  $('additional-modules').hidden = false;
  financeButtons().forEach(b => $('additional-actions').append(b));
 }

 if (can(['supervisor', 'obras']) && !can(['gerencia', 'bodega'])) {
  $('role-cards').append(roleCard('Supervisión de Obras y Terreno', 'Gestión de obras, presupuestos y requerimientos', 'Crear obras, solicitar materiales y consultar catálogo', 'supervisor-card', [
   action('obras', 'Mis Obras', 'btn-primary'),
   action('obras', 'Nueva Obra', 'btn-outline-primary', true),
   action('presupuestos', 'Presupuestos', 'btn-outline-secondary'),
   action('solicitudes', 'Nueva solicitud', 'btn-success', true),
   action('solicitudes', 'Mis solicitudes', 'btn-outline-success'),
   action('articulos', 'Consultar catálogo', 'btn-outline-secondary')
  ]));
 }

 // Botones de Bodega
 if (can(['bodega', 'gerencia'])) {
  $('warehouse-actions').append(
   action('articulos', 'Abrir inventario', 'btn-outline-primary'),
   action('articulos', 'Crear artículo', 'btn-outline-success', true),
   action('categorias', 'Categorías', 'btn-outline-secondary'),
   action('ingresos', 'Registrar ingreso', 'btn-success', true),
   action('ingresos', 'Ver ingresos', 'btn-outline-success'),
   action('salidas', 'Registrar salida', 'btn-danger', true),
   action('salidas', 'Ver salidas', 'btn-outline-danger'),
   action('solicitudes', 'Solicitudes de obra', 'btn-outline-info'),
   action('obras', 'Obras activas', 'btn-outline-secondary')
  );
  const botonOperaciones = node('button', 'Mermas, devoluciones y correcciones', 'btn btn-outline-danger');
  botonOperaciones.type = 'button';
  botonOperaciones.onclick = abrirOperaciones;
  $('warehouse-actions').append(botonOperaciones);
 } else {
  $('warehouse-actions').append(action('articulos', 'Consultar inventario', 'btn-outline-primary'));
 }

 const visibleResources = new Set();
 for (const [key, title] of Object.entries(names)) {
  let visible = false;
  if (key === 'articulos') {
   visible = true;
  } else if (key === 'trabajadores' || key === 'kardex') {
   visible = can(['gerencia']);
  } else if (key === 'precios') {
   visible = can(['gerencia', 'finanzas', 'bodega']);
  } else if ([
   'clientes', 'proveedores', 'facturas', 'presupuestos-venta',
   'detalles-presupuesto', 'documentos-venta', 'notas-credito'
  ].includes(key)) {
   visible = can(['gerencia', 'finanzas']);
  } else if (['categorias', 'ingresos', 'salidas'].includes(key)) {
   visible = can(['bodega', 'gerencia']);
  } else if (key === 'obras') {
   visible = can(['bodega', 'gerencia', 'finanzas', 'supervisor', 'obras']);
  } else if (key === 'presupuestos') {
   visible = can(['gerencia', 'finanzas', 'supervisor', 'obras']);
  } else if (key === 'solicitudes') {
   visible = can(['bodega', 'gerencia', 'supervisor', 'obras']);
  }

  if (!visible) continue;
  visibleResources.add(key);
 }
 if (can(['bodega', 'gerencia'])) visibleResources.add('operaciones');
 buildSidebarNavigation(visibleResources);

 goHome();
 $('alerts-menu').hidden = false;
 if (can(['gerencia'])) renderManagementDashboard();
 else renderAreaDashboard();
 refreshAlerts();
}

function reportCenterAction() {
 const button = node('button', undefined, 'btn btn-outline-primary');
 button.type = 'button';
 const icon = node('i', undefined, 'bi bi-file-earmark-bar-graph me-2');
 icon.setAttribute('aria-hidden', 'true');
 button.append(icon, document.createTextNode('Reportes'));
 button.onclick = openReportCenter;
 return button;
}

function dashboardAction() {
 const button = node('button', undefined, 'btn btn-outline-primary');
 button.type = 'button';
 const icon = node('i', undefined, 'bi bi-speedometer2 me-2');
 icon.setAttribute('aria-hidden', 'true');
 button.append(icon, node('span', 'Dashboard'));
 button.onclick = () => {
  goHome();
  $('manager-dashboard').scrollIntoView({ behavior: 'smooth', block: 'start' });
 };
 return button;
}

const alertsToggle = typeof document === 'undefined' ? null : document.getElementById('alerts-toggle');
if (alertsToggle) {
 alertsToggle.onclick = async () => {
  const panel = $('alerts-panel');
  const open = panel.hidden;
  panel.hidden = !open;
  alertsToggle.setAttribute('aria-expanded', String(open));
  if (open) await refreshAlerts();
 };
}

const userMenuToggle = typeof document === 'undefined'
 ? null : document.getElementById('user-menu-toggle');
if (userMenuToggle) {
 userMenuToggle.onclick = () => {
  const panel = $('user-menu-panel');
  const open = panel.hidden;
  panel.hidden = !open;
  userMenuToggle.setAttribute('aria-expanded', String(open));
 };
 document.addEventListener('click', event => {
  const menu = document.getElementById('user-menu');
  if (menu && !menu.contains(event.target)) closeUserMenu();
 });
 document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closeUserMenu();
 });
}

const accountOpen = typeof document === 'undefined'
 ? null : document.getElementById('account-open');
if (accountOpen) accountOpen.onclick = openAccount;

const accountHome = typeof document === 'undefined'
 ? null : document.getElementById('account-home');
if (accountHome) accountHome.onclick = goHome;
