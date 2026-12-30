'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

let projects = [];
let activeFilter = 'all';
let hasLoadedOnce = false;
let isFetching = false;

const appEl = document.getElementById('app');
const listEl = document.getElementById('port-list');
const refreshBtn = document.getElementById('refresh-btn');
const nodeBadge = document.getElementById('node-badge');
const lastUpdatedEl = document.getElementById('last-updated');
const searchInput = document.getElementById('search-input');
const searchKbd = document.getElementById('search-kbd');
const searchClear = document.getElementById('search-clear');
const filterGroup = document.getElementById('filter-group');
const resultsMeta = document.getElementById('results-meta');
const versionMeta = document.getElementById('version-meta');

const loginOverlay = document.getElementById('login-overlay');
const loginForm = document.getElementById('login-form');
const loginTokenInput = document.getElementById('login-token');
const toggleTokenBtn = document.getElementById('toggle-token-btn');
const iconEyeOpen = document.getElementById('icon-eye-open');
const iconEyeClosed = document.getElementById('icon-eye-closed');
const loginSubmit = document.getElementById('login-submit');
const loginError = document.getElementById('login-error');

const filterButtons = Array.from(filterGroup.querySelectorAll('.seg-btn'));
const countEls = {
  all: filterGroup.querySelector('[data-count="all"]'),
  online: filterGroup.querySelector('[data-count="online"]'),
  offline: filterGroup.querySelector('[data-count="offline"]'),
  exposed: filterGroup.querySelector('[data-count="exposed"]'),
};

function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createSvg(width, height, viewBox, className, shapes) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.setAttribute('aria-hidden', 'true');
  if (className) {
    svg.setAttribute('class', className);
  }

  for (const shape of shapes) {
    const node = document.createElementNS(SVG_NS, shape.tag);
    for (const [attr, val] of Object.entries(shape.attrs)) {
      node.setAttribute(attr, String(val));
    }
    svg.appendChild(node);
  }
  return svg;
}

function createStrokeIcon(size, className, shapes) {
  const svg = createSvg(size, size, '0 0 16 16', className, shapes);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.5');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  return svg;
}

function createCopyIcon() {
  return createStrokeIcon(13, 'icon-copy', [
    { tag: 'rect', attrs: { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 } },
    { tag: 'path', attrs: { d: 'M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5' } },
  ]);
}

function createCheckIcon() {
  return createStrokeIcon(13, 'icon-check', [
    { tag: 'path', attrs: { d: 'M3.25 8.5 6.5 11.75 12.75 4.5' } },
  ]);
}

function createGlobeIcon() {
  return createStrokeIcon(13, 'tunnel-icon', [
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 6 } },
    { tag: 'path', attrs: { d: 'M2.25 8h11.5' } },
    { tag: 'path', attrs: { d: 'M8 2a9.5 9.5 0 0 1 2.5 6A9.5 9.5 0 0 1 8 14a9.5 9.5 0 0 1-2.5-6A9.5 9.5 0 0 1 8 2Z' } },
  ]);
}

function createExternalIcon() {
  return createStrokeIcon(12, 'icon-external', [
    { tag: 'path', attrs: { d: 'M6.5 3.5h-3A1.5 1.5 0 0 0 2 5v7.5A1.5 1.5 0 0 0 3.5 14H11a1.5 1.5 0 0 0 1.5-1.5v-3' } },
    { tag: 'path', attrs: { d: 'M9.5 2H14v4.5' } },
    { tag: 'path', attrs: { d: 'M7.5 8.5 14 2' } },
  ]);
}

function createGitHubIcon() {
  const svg = createSvg(13, 13, '0 0 16 16', 'icon-github', [
    {
      tag: 'path',
      attrs: {
        fill: 'currentColor',
        d: 'M8 1.25a6.75 6.75 0 0 0-2.13 13.15c.34.06.46-.15.46-.33v-1.15c-1.88.41-2.28-.9-2.28-.9-.31-.78-.75-.99-.75-.99-.62-.42.05-.41.05-.41.68.05 1.04.7 1.04.7.6 1.04 1.58.74 1.97.56.06-.44.24-.74.43-.91-1.5-.17-3.08-.75-3.08-3.35 0-.74.26-1.35.7-1.82-.07-.17-.3-.86.07-1.79 0 0 .57-.18 1.86.7a6.45 6.45 0 0 1 3.38 0c1.29-.88 1.86-.7 1.86-.7.37.93.14 1.62.07 1.79.43.47.7 1.08.7 1.82 0 2.61-1.59 3.18-3.1 3.35.25.21.46.63.46 1.27v1.88c0 .18.12.4.47.33A6.75 6.75 0 0 0 8 1.25Z',
      },
    },
  ]);
  return svg;
}

function createAlertIcon() {
  return createStrokeIcon(18, 'state-icon', [
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 6.25 } },
    { tag: 'path', attrs: { d: 'M8 5v3.5' } },
    { tag: 'circle', attrs: { cx: 8, cy: 11.25, r: 0.6, fill: 'currentColor', stroke: 'none' } },
  ]);
}

function createEmptyIcon() {
  return createStrokeIcon(18, 'state-icon', [
    { tag: 'circle', attrs: { cx: 7.25, cy: 7.25, r: 4.75 } },
    { tag: 'path', attrs: { d: 'm10.75 10.75 3 3' } },
  ]);
}

function sanitizeHttpUrl(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeTunnelHost(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const host = raw.trim();
  if (!host || host.length > 253 || !RFC1123_HOST_RE.test(host)) {
    return null;
  }
  return host;
}

function createExternalLink(href, className) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  if (className) {
    a.className = className;
  }
  return a;
}

function setTokenVisibility(visible) {
  loginTokenInput.type = visible ? 'text' : 'password';
  toggleTokenBtn.setAttribute('aria-pressed', visible ? 'true' : 'false');
  toggleTokenBtn.setAttribute('aria-label', visible ? 'Hide access token' : 'Show access token');
  iconEyeOpen.hidden = visible;
  iconEyeClosed.hidden = !visible;
}

function showLoginOverlay(errorText) {
  projects = [];
  hasLoadedOnce = false;
  updateCounts();
  clearElement(listEl);
  resultsMeta.hidden = true;
  nodeBadge.hidden = true;
  lastUpdatedEl.hidden = true;

  setTokenVisibility(false);
  loginOverlay.hidden = false;
  appEl.inert = true;

  if (errorText) {
    loginError.textContent = errorText;
    loginError.hidden = false;
  } else {
    loginError.textContent = '';
    loginError.hidden = true;
  }
  loginTokenInput.focus();
}

function hideLoginOverlay() {
  loginOverlay.hidden = true;
  appEl.inert = false;
  loginError.textContent = '';
  loginError.hidden = true;
  setTokenVisibility(false);
}

function updateNodeBadge(nodeId) {
  clearElement(nodeBadge);
  if (typeof nodeId === 'string' && nodeId.trim()) {
    const dot = document.createElement('span');
    dot.className = 'node-badge-dot';
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = nodeId.trim();
    nodeBadge.append(dot, text);
    nodeBadge.title = `Node: ${nodeId.trim()}`;
    nodeBadge.hidden = false;
  } else {
    nodeBadge.hidden = true;
  }
}

function updateTimestamp(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  lastUpdatedEl.textContent = `Updated ${hh}:${mm}:${ss}`;
  lastUpdatedEl.dateTime = date.toISOString();
  lastUpdatedEl.title = date.toLocaleString();
  lastUpdatedEl.hidden = false;
}

function updateVersion(version) {
  if (typeof version === 'string' && version.trim()) {
    versionMeta.textContent = `v${version.trim()}`;
    versionMeta.hidden = false;
  } else {
    versionMeta.hidden = true;
  }
}

function renderSkeleton() {
  clearElement(listEl);
  resultsMeta.hidden = true;
  const wrap = document.createElement('div');
  wrap.className = 'skeleton-list';
  wrap.setAttribute('aria-label', 'Loading services');

  for (let i = 0; i < 6; i += 1) {
    const row = document.createElement('div');
    row.className = 'skeleton-row';
    const b1 = document.createElement('div');
    b1.className = 'skeleton-bar skeleton-bar-service';
    const b2 = document.createElement('div');
    b2.className = 'skeleton-bar skeleton-bar-port';
    const b3 = document.createElement('div');
    b3.className = 'skeleton-bar skeleton-bar-tunnel';
    const b4 = document.createElement('div');
    b4.className = 'skeleton-bar skeleton-bar-actions';
    row.append(b1, b2, b3, b4);
    wrap.appendChild(row);
  }
  listEl.appendChild(wrap);
}

function renderStateBox({ title, description, isError, actionLabel, onAction }) {
  clearElement(listEl);
  resultsMeta.hidden = true;

  const box = document.createElement('div');
  box.className = isError ? 'state-box is-error' : 'state-box';
  if (isError) {
    box.setAttribute('role', 'alert');
  }

  box.appendChild(isError ? createAlertIcon() : createEmptyIcon());

  const titleEl = document.createElement('p');
  titleEl.className = 'state-title';
  titleEl.textContent = title;
  box.appendChild(titleEl);

  if (description) {
    const descEl = document.createElement('p');
    descEl.className = 'state-desc';
    descEl.textContent = description;
    box.appendChild(descEl);
  }

  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary state-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
    box.appendChild(btn);
  }

  listEl.appendChild(box);
}

function updateCounts() {
  let online = 0;
  let offline = 0;
  let exposed = 0;

  for (const p of projects) {
    if (p.status === 'online') {
      online += 1;
    } else {
      offline += 1;
    }
    if (sanitizeTunnelHost(p.tunnel)) {
      exposed += 1;
    }
  }

  countEls.all.textContent = String(projects.length);
  countEls.online.textContent = String(online);
  countEls.offline.textContent = String(offline);
  countEls.exposed.textContent = String(exposed);
}

function updateSearchAffordances() {
  const hasQuery = searchInput.value.length > 0;
  searchClear.hidden = !hasQuery;
  searchKbd.hidden = hasQuery || document.activeElement === searchInput;
}

function setActiveFilter(nextFilter) {
  activeFilter = nextFilter;
  for (const btn of filterButtons) {
    const selected = btn.dataset.filter === activeFilter;
    btn.classList.toggle('is-active', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
  applyFilter();
}

function resetFilters() {
  searchInput.value = '';
  updateSearchAffordances();
  setActiveFilter('all');
}

function matchesStatusFilter(project) {
  if (activeFilter === 'online') {
    return project.status === 'online';
  }
  if (activeFilter === 'offline') {
    return project.status !== 'online';
  }
  if (activeFilter === 'exposed') {
    return Boolean(sanitizeTunnelHost(project.tunnel));
  }
  return true;
}

function matchesQuery(project, term) {
  if (!term) {
    return true;
  }
  const fields = [
    project.name,
    project.port,
    project.tunnel,
    project.scope,
    project.github && project.github !== 'Local Only' ? project.github : '',
    project.type,
  ];
  for (const field of fields) {
    if (field !== null && field !== undefined && String(field).toLowerCase().includes(term)) {
      return true;
    }
  }
  return false;
}

function applyFilter() {
  updateSearchAffordances();
  const term = searchInput.value.trim().toLowerCase();
  const filtered = projects.filter(
    (p) => matchesStatusFilter(p) && matchesQuery(p, term)
  );
  renderProjects(filtered, term);
}

async function copyText(value) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall through to legacy selection copy.
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.className = 'sr-only';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(textarea);
  return ok;
}

function createCopyButton(portStr) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'copy-btn';
  btn.setAttribute('aria-label', `Copy port ${portStr}`);
  btn.title = `Copy ${portStr}`;
  btn.appendChild(createCopyIcon());

  let resetTimer = null;

  btn.addEventListener('click', async () => {
    const copied = await copyText(portStr);
    if (!copied) {
      return;
    }
    if (resetTimer) {
      clearTimeout(resetTimer);
    }
    clearElement(btn);
    btn.classList.add('is-copied');
    btn.setAttribute('aria-label', `Copied port ${portStr}`);
    btn.appendChild(createCheckIcon());
    const label = document.createElement('span');
    label.className = 'copy-feedback';
    label.textContent = 'Copied';
    btn.appendChild(label);

    resetTimer = setTimeout(() => {
      clearElement(btn);
      btn.classList.remove('is-copied');
      btn.setAttribute('aria-label', `Copy port ${portStr}`);
      btn.appendChild(createCopyIcon());
      resetTimer = null;
    }, 1500);
  });

  return btn;
}

function hasMixedScopes(items) {
  let hasGlobal = false;
  let hasLocal = false;
  for (const item of items) {
    if (item.scope === 'machine-local') {
      hasLocal = true;
    } else {
      hasGlobal = true;
    }
    if (hasGlobal && hasLocal) {
      return true;
    }
  }
  return false;
}

function renderProjects(data, term) {
  if (projects.length === 0) {
    renderStateBox({
      title: 'No services registered',
      description: 'Register a service with portctl and refresh to inspect it here.',
      isError: false,
    });
    return;
  }

  if (data.length === 0) {
    const desc = term
      ? `No services match "${searchInput.value.trim()}" in the current view.`
      : 'No services match the selected filter.';
    renderStateBox({
      title: 'No matching services',
      description: desc,
      isError: false,
      actionLabel: 'Clear filters',
      onAction: resetFilters,
    });
    return;
  }

  const showScopeTag = hasMixedScopes(projects);
  clearElement(listEl);

  const table = document.createElement('table');
  table.className = 'ports-table';

  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const columns = [
    { label: 'Service', className: 'col-service' },
    { label: 'Port', className: 'col-port' },
    { label: 'Tunnel', className: 'col-tunnel' },
    { label: 'Actions', className: 'col-actions' },
  ];
  for (const col of columns) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.className = col.className;
    th.textContent = col.label;
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const fragment = document.createDocumentFragment();

  for (const p of data) {
    const isOnline = p.status === 'online';
    const portNum = Number.isInteger(Number(p.port)) ? Number(p.port) : 0;
    const validPort = portNum >= 1 && portNum <= 65535;
    const safeTunnel = sanitizeTunnelHost(p.tunnel);
    const safeRepoUrl =
      p.github && p.github !== 'Local Only' ? sanitizeHttpUrl(p.github) : null;

    const tr = document.createElement('tr');
    tr.className = isOnline ? 'port-row is-online' : 'port-row is-offline';

    // Service cell
    const tdService = document.createElement('td');
    tdService.className = 'td-service';

    const serviceCell = document.createElement('div');
    serviceCell.className = 'service-cell';

    const dot = document.createElement('span');
    dot.className = isOnline ? 'status-dot is-online' : 'status-dot is-offline';
    dot.title = isOnline ? 'Online' : 'Offline';
    dot.setAttribute('aria-hidden', 'true');

    const statusSr = document.createElement('span');
    statusSr.className = 'sr-only';
    statusSr.textContent = isOnline ? 'Online: ' : 'Offline: ';

    const nameEl = document.createElement('span');
    nameEl.className = 'service-name';
    nameEl.textContent = String(p.name || 'unnamed');
    nameEl.title = String(p.name || 'unnamed');

    serviceCell.append(dot, statusSr, nameEl);

    if (showScopeTag) {
      const isLocal = p.scope === 'machine-local';
      const scopeEl = document.createElement('span');
      scopeEl.className = isLocal ? 'scope-tag is-local' : 'scope-tag';
      scopeEl.textContent = isLocal ? 'local' : 'global';
      serviceCell.appendChild(scopeEl);
    }

    tdService.appendChild(serviceCell);

    // Port cell
    const tdPort = document.createElement('td');
    tdPort.className = 'td-port';

    const portWrap = document.createElement('div');
    portWrap.className = 'port-cell';

    const portCode = document.createElement('code');
    portCode.className = 'port-code';
    portCode.textContent = validPort ? `:${portNum}` : '—';
    portWrap.appendChild(portCode);

    if (validPort) {
      portWrap.appendChild(createCopyButton(String(portNum)));
    }
    tdPort.appendChild(portWrap);

    // Tunnel cell
    const tdTunnel = document.createElement('td');
    tdTunnel.className = safeTunnel ? 'td-tunnel' : 'td-tunnel is-empty';

    if (safeTunnel) {
      const tunnelLink = createExternalLink(`https://${safeTunnel}`, 'tunnel-link');
      tunnelLink.title = `https://${safeTunnel}`;
      tunnelLink.appendChild(createGlobeIcon());
      const hostSpan = document.createElement('span');
      hostSpan.className = 'tunnel-host';
      hostSpan.textContent = safeTunnel;
      tunnelLink.appendChild(hostSpan);
      tdTunnel.appendChild(tunnelLink);
    } else {
      const emptyDash = document.createElement('span');
      emptyDash.className = 'cell-empty';
      emptyDash.setAttribute('aria-label', 'No public tunnel');
      emptyDash.textContent = '—';
      tdTunnel.appendChild(emptyDash);
    }

    // Actions cell
    const tdActions = document.createElement('td');
    tdActions.className = 'td-actions';

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'actions-cell';

    if (safeRepoUrl) {
      const ghLink = createExternalLink(safeRepoUrl, 'action-link action-link-icon');
      ghLink.setAttribute('aria-label', `GitHub repository for ${String(p.name || 'service')}`);
      ghLink.title = safeRepoUrl;
      ghLink.appendChild(createGitHubIcon());
      actionsWrap.appendChild(ghLink);
    }

    if (validPort) {
      const openLink = createExternalLink(`http://localhost:${portNum}`, 'action-link');
      openLink.setAttribute('aria-label', `Open ${String(p.name || 'service')} on localhost:${portNum}`);
      const openText = document.createElement('span');
      openText.textContent = 'Open';
      openLink.append(openText, createExternalIcon());
      actionsWrap.appendChild(openLink);
    }

    if (actionsWrap.childElementCount === 0) {
      tdActions.classList.add('is-empty');
    }

    tdActions.appendChild(actionsWrap);

    tr.append(tdService, tdPort, tdTunnel, tdActions);
    fragment.appendChild(tr);
  }

  tbody.appendChild(fragment);
  table.appendChild(tbody);
  listEl.appendChild(table);

  if (data.length !== projects.length) {
    resultsMeta.textContent = `Showing ${data.length} of ${projects.length} services`;
    resultsMeta.hidden = false;
  } else {
    resultsMeta.textContent = `${projects.length} ${projects.length === 1 ? 'service' : 'services'}`;
    resultsMeta.hidden = false;
  }
}

function setRefreshingState(loading) {
  isFetching = loading;
  refreshBtn.disabled = loading;
  refreshBtn.classList.toggle('is-loading', loading);
  refreshBtn.setAttribute('aria-busy', loading ? 'true' : 'false');
}

async function fetchPorts() {
  if (isFetching) {
    return;
  }
  setRefreshingState(true);
  if (!hasLoadedOnce) {
    renderSkeleton();
  }

  try {
    const resp = await fetch('/api/ports', { credentials: 'same-origin' });

    if (resp.status === 401) {
      showLoginOverlay();
      return;
    }

    if (resp.status === 403) {
      hideLoginOverlay();
      renderStateBox({
        title: 'Server configuration required',
        description:
          'Remote or proxied access requires PORT_MANAGER_AUTH_TOKEN to be configured on the server.',
        isError: true,
        actionLabel: 'Retry',
        onAction: fetchPorts,
      });
      return;
    }

    if (resp.status === 429) {
      hideLoginOverlay();
      const retry = resp.headers.get('retry-after');
      const waitMsg = retry
        ? `Rate limit reached. Wait ${retry}s before refreshing again.`
        : 'Rate limit reached. Please wait a moment and retry.';
      renderStateBox({
        title: 'Too many requests',
        description: waitMsg,
        isError: true,
        actionLabel: 'Retry',
        onAction: fetchPorts,
      });
      return;
    }

    if (!resp.ok) {
      throw new Error(`Server returned HTTP ${resp.status} while querying portctl.`);
    }

    hideLoginOverlay();
    const data = await resp.json();
    projects = Array.isArray(data.ports) ? data.ports : [];
    hasLoadedOnce = true;

    updateNodeBadge(data.node_id);
    updateVersion(data.version);
    updateTimestamp(new Date());
    updateCounts();
    applyFilter();
  } catch (err) {
    renderStateBox({
      title: 'Unable to load ports',
      description:
        err instanceof Error ? err.message : 'Unexpected network error while contacting server.',
      isError: true,
      actionLabel: 'Retry',
      onAction: fetchPorts,
    });
  } finally {
    setRefreshingState(false);
  }
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = loginTokenInput.value.trim();
  if (!token) {
    loginError.textContent = 'Enter your access token.';
    loginError.hidden = false;
    loginTokenInput.focus();
    return;
  }

  loginError.hidden = true;
  loginSubmit.disabled = true;
  loginSubmit.textContent = 'Unlocking...';

  try {
    const resp = await fetch('/api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });

    if (resp.ok) {
      loginTokenInput.value = '';
      hideLoginOverlay();
      await fetchPorts();
      return;
    }

    if (resp.status === 429) {
      const retry = resp.headers.get('retry-after') || '60';
      loginError.textContent = `Too many attempts. Retry in ${retry}s.`;
      loginError.hidden = false;
      return;
    }

    if (resp.status === 403) {
      loginError.textContent = 'Server authentication is not configured or origin was rejected.';
      loginError.hidden = false;
      return;
    }

    loginError.textContent = 'Invalid access token.';
    loginError.hidden = false;
    loginTokenInput.select();
  } catch {
    loginError.textContent = 'Network error while unlocking. Check your connection and retry.';
    loginError.hidden = false;
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = 'Unlock';
  }
});

toggleTokenBtn.addEventListener('click', () => {
  const nextVisible = loginTokenInput.type === 'password';
  setTokenVisibility(nextVisible);
  loginTokenInput.focus();
});

searchInput.addEventListener('input', applyFilter);
searchInput.addEventListener('focus', updateSearchAffordances);
searchInput.addEventListener('blur', updateSearchAffordances);

searchInput.addEventListener('keydown', (e) => {
  if (e.isComposing) {
    return;
  }
  if (e.key === 'Escape') {
    if (searchInput.value) {
      searchInput.value = '';
      applyFilter();
    }
    searchInput.blur();
  }
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  applyFilter();
  searchInput.focus();
});

filterGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.seg-btn');
  if (!btn || !btn.dataset.filter) {
    return;
  }
  setActiveFilter(btn.dataset.filter);
});

refreshBtn.addEventListener('click', fetchPorts);

document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) {
    return;
  }
  if (!loginOverlay.hidden) {
    return;
  }
  if (e.key !== '/') {
    return;
  }
  const active = document.activeElement;
  if (
    active &&
    (active.tagName === 'INPUT' ||
      active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' ||
      active.isContentEditable)
  ) {
    return;
  }
  e.preventDefault();
  searchInput.focus();
  searchInput.select();
});

fetchPorts();
