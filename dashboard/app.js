'use strict';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

const STORAGE_THEME_KEY = 'pm_theme';
const STORAGE_VIEW_KEY = 'pm_view';
const STORAGE_SORT_KEY = 'pm_sort';

const IS_LOCAL_HOST = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(
  window.location.hostname
);

let projects = [];
let activeFilter = 'all';
let activeView = readStorage(STORAGE_VIEW_KEY) === 'table' ? 'table' : 'grid';
let activeSort = readStorage(STORAGE_SORT_KEY) === 'port' ? 'port' : 'online';
let hasLoadedOnce = false;
let isFetching = false;

const rootEl = document.documentElement;
const appEl = document.getElementById('app');
const listEl = document.getElementById('port-list');
const refreshBtn = document.getElementById('refresh-btn');
const themeToggle = document.getElementById('theme-toggle');
const iconThemeSun = document.getElementById('icon-theme-sun');
const iconThemeMoon = document.getElementById('icon-theme-moon');
const livePill = document.getElementById('live-pill');
const livePillText = document.getElementById('live-pill-text');
const nodeBadge = document.getElementById('node-badge');
const lastUpdatedEl = document.getElementById('last-updated');

const kpiOnlineEl = document.getElementById('kpi-online');
const kpiTotalSubEl = document.getElementById('kpi-total-sub');
const kpiExposedEl = document.getElementById('kpi-exposed');
const kpiOfflineEl = document.getElementById('kpi-offline');
const healthMeterEl = document.getElementById('health-meter');
const kpiCards = Array.from(document.querySelectorAll('.kpi-card'));

const searchInput = document.getElementById('search-input');
const searchKbd = document.getElementById('search-kbd');
const searchClear = document.getElementById('search-clear');
const filterGroup = document.getElementById('filter-group');
const sortToggle = document.getElementById('sort-toggle');
const sortLabel = document.getElementById('sort-label');
const viewGroup = document.getElementById('view-group');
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
const viewButtons = Array.from(viewGroup.querySelectorAll('.view-btn'));
const countEls = {
  all: filterGroup.querySelector('[data-count="all"]'),
  online: filterGroup.querySelector('[data-count="online"]'),
  offline: filterGroup.querySelector('[data-count="offline"]'),
  exposed: filterGroup.querySelector('[data-count="exposed"]'),
};

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private mode restrictions.
  }
}

function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  rootEl.setAttribute('data-theme', normalized);
  const isLight = normalized === 'light';
  iconThemeSun.hidden = isLight;
  iconThemeMoon.hidden = !isLight;
  const label = isLight ? 'Switch to dark theme' : 'Switch to light theme';
  themeToggle.setAttribute('aria-label', label);
  themeToggle.title = label;
}

function applySortControl() {
  const isPortSort = activeSort === 'port';
  sortLabel.textContent = isPortSort ? 'By port' : 'Online first';
  sortToggle.classList.toggle('is-alt', isPortSort);
  sortToggle.setAttribute(
    'aria-label',
    isPortSort ? 'Sorted by port. Click to sort online first' : 'Sorted online first. Click to sort by port'
  );
}

function applyViewControl() {
  for (const btn of viewButtons) {
    const selected = btn.dataset.view === activeView;
    btn.classList.toggle('is-active', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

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

function createCheckIcon() {
  return createStrokeIcon(12, 'icon-check', [
    { tag: 'path', attrs: { d: 'M3.25 8.5 6.5 11.75 12.75 4.5' } },
  ]);
}

function createCopyIcon() {
  return createStrokeIcon(12, 'icon-copy', [
    { tag: 'rect', attrs: { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 } },
    {
      tag: 'path',
      attrs: {
        d: 'M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5',
      },
    },
  ]);
}

function createGlobeIcon() {
  return createStrokeIcon(13, 'tunnel-icon', [
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 6 } },
    { tag: 'path', attrs: { d: 'M2.25 8h11.5' } },
    {
      tag: 'path',
      attrs: {
        d: 'M8 2a9.5 9.5 0 0 1 2.5 6A9.5 9.5 0 0 1 8 14a9.5 9.5 0 0 1-2.5-6A9.5 9.5 0 0 1 8 2Z',
      },
    },
  ]);
}

function createGitHubIcon() {
  return createSvg(13, 13, '0 0 16 16', 'icon-github', [
    {
      tag: 'path',
      attrs: {
        fill: 'currentColor',
        d: 'M8 1.25a6.75 6.75 0 0 0-2.13 13.15c.34.06.46-.15.46-.33v-1.15c-1.88.41-2.28-.9-2.28-.9-.31-.78-.75-.99-.75-.99-.62-.42.05-.41.05-.41.68.05 1.04.7 1.04.7.6 1.04 1.58.74 1.97.56.06-.44.24-.74.43-.91-1.5-.17-3.08-.75-3.08-3.35 0-.74.26-1.35.7-1.82-.07-.17-.3-.86.07-1.79 0 0 .57-.18 1.86.7a6.45 6.45 0 0 1 3.38 0c1.29-.88 1.86-.7 1.86-.7.37.93.14 1.62.07 1.79.43.47.7 1.08.7 1.82 0 2.61-1.59 3.18-3.1 3.35.25.21.46.63.46 1.27v1.88c0 .18.12.4.47.33A6.75 6.75 0 0 0 8 1.25Z',
      },
    },
  ]);
}

function createAlertIcon() {
  return createStrokeIcon(20, 'state-icon', [
    { tag: 'circle', attrs: { cx: 8, cy: 8, r: 6.25 } },
    { tag: 'path', attrs: { d: 'M8 5v3.5' } },
    { tag: 'circle', attrs: { cx: 8, cy: 11.25, r: 0.6, fill: 'currentColor', stroke: 'none' } },
  ]);
}

function createEmptyIcon() {
  return createStrokeIcon(20, 'state-icon', [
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
  updateMetrics();
  clearElement(listEl);
  resultsMeta.hidden = true;
  livePill.hidden = true;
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
  if (typeof nodeId === 'string' && nodeId.trim()) {
    nodeBadge.textContent = nodeId.trim();
    nodeBadge.title = `Node: ${nodeId.trim()}`;
    nodeBadge.hidden = false;
  } else {
    nodeBadge.textContent = '';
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

  const grid = document.createElement('div');
  grid.className = 'skeleton-grid';
  grid.setAttribute('aria-label', 'Loading services');

  for (let i = 0; i < 6; i += 1) {
    const card = document.createElement('div');
    card.className = 'skeleton-card';

    const top = document.createElement('div');
    top.className = 'skeleton-row-top';
    const titleBar = document.createElement('div');
    titleBar.className = 'skeleton-bar skeleton-bar-title';
    const portBar = document.createElement('div');
    portBar.className = 'skeleton-bar skeleton-bar-port';
    top.append(titleBar, portBar);

    const tunnelBar = document.createElement('div');
    tunnelBar.className = 'skeleton-bar skeleton-bar-tunnel';

    const footerBar = document.createElement('div');
    footerBar.className = 'skeleton-bar skeleton-bar-footer';

    card.append(top, tunnelBar, footerBar);
    grid.appendChild(card);
  }
  listEl.appendChild(grid);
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

function updateMetrics() {
  const total = projects.length;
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

  countEls.all.textContent = String(total);
  countEls.online.textContent = String(online);
  countEls.offline.textContent = String(offline);
  countEls.exposed.textContent = String(exposed);

  kpiOnlineEl.textContent = String(online);
  kpiTotalSubEl.textContent = `/ ${total} ${total === 1 ? 'service' : 'services'}`;
  kpiExposedEl.textContent = String(exposed);
  kpiOfflineEl.textContent = String(offline);

  healthMeterEl.max = Math.max(total, 1);
  healthMeterEl.value = online;

  if (hasLoadedOnce) {
    livePillText.textContent = `${online} / ${total} online`;
    livePill.classList.toggle('has-online', online > 0);
    livePill.hidden = false;
  } else {
    livePill.hidden = true;
  }
}

function updateSearchAffordances() {
  const hasQuery = searchInput.value.length > 0;
  searchClear.hidden = !hasQuery;
  searchKbd.hidden = hasQuery || document.activeElement === searchInput;
}

function syncFilterHighlights() {
  for (const btn of filterButtons) {
    const selected = btn.dataset.filter === activeFilter;
    btn.classList.toggle('is-active', selected);
    btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
  for (const card of kpiCards) {
    const selected = card.dataset.kpiFilter === activeFilter;
    card.classList.toggle('is-active', selected);
    card.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

function setActiveFilter(nextFilter) {
  activeFilter = nextFilter;
  syncFilterHighlights();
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
    project.scope === 'machine-local' ? 'local' : '',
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

function sortProjects(items) {
  return [...items].sort((a, b) => {
    if (activeSort === 'online') {
      const aOn = a.status === 'online' ? 0 : 1;
      const bOn = b.status === 'online' ? 0 : 1;
      if (aOn !== bOn) {
        return aOn - bOn;
      }
    }
    const portDiff = Number(a.port) - Number(b.port);
    if (portDiff !== 0) {
      return portDiff;
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

function applyFilter() {
  updateSearchAffordances();
  const term = searchInput.value.trim().toLowerCase();
  const filtered = projects.filter(
    (p) => matchesStatusFilter(p) && matchesQuery(p, term)
  );
  const sorted = sortProjects(filtered);
  renderProjects(sorted, term);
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

function createPortPill(portNum, validPort) {
  if (!validPort) {
    const fallback = document.createElement('span');
    fallback.className = 'port-pill-static';
    fallback.textContent = '—';
    return fallback;
  }

  const portStr = String(portNum);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'port-pill';
  btn.setAttribute('aria-label', `Copy port ${portStr}`);
  btn.title = `Click to copy port ${portStr}`;

  const renderIdle = () => {
    clearElement(btn);
    btn.classList.remove('is-copied');
    btn.setAttribute('aria-label', `Copy port ${portStr}`);
    const code = document.createElement('span');
    code.textContent = `:${portStr}`;
    btn.appendChild(code);
  };

  renderIdle();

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
    label.textContent = 'Copied';
    btn.appendChild(label);

    resetTimer = setTimeout(() => {
      renderIdle();
      resetTimer = null;
    }, 1500);
  });

  return btn;
}

function createCopyPortCta(portNum) {
  const portStr = String(portNum);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cta-btn';
  btn.setAttribute('aria-label', `Copy port ${portStr}`);

  const renderIdle = () => {
    clearElement(btn);
    btn.classList.remove('is-copied');
    btn.appendChild(createCopyIcon());
    const label = document.createElement('span');
    label.textContent = `Copy :${portStr}`;
    btn.appendChild(label);
  };

  renderIdle();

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
    btn.appendChild(createCheckIcon());
    const label = document.createElement('span');
    label.textContent = 'Copied';
    btn.appendChild(label);

    resetTimer = setTimeout(() => {
      renderIdle();
      resetTimer = null;
    }, 1500);
  });

  return btn;
}

function createPrimaryAction(project, portNum, validPort, safeTunnel) {
  const serviceName = String(project.name || 'service');

  if (!IS_LOCAL_HOST && safeTunnel) {
    const appLink = createExternalLink(
      `https://${safeTunnel}`,
      'cta-btn cta-btn-primary'
    );
    appLink.setAttribute('aria-label', `Open ${serviceName} at ${safeTunnel}`);
    appLink.textContent = 'Open App ↗';
    return appLink;
  }

  if (validPort) {
    const localUrl = `http://127.0.0.1:${portNum}`;
    const localLink = createExternalLink(localUrl, 'cta-btn cta-btn-primary');
    localLink.setAttribute('aria-label', `Open ${serviceName} at 127.0.0.1:${portNum}`);
    localLink.textContent = `127.0.0.1:${portNum} ↗`;
    return localLink;
  }

  return null;
}

function createTunnelElement(safeTunnel, portNum, validPort) {
  if (!safeTunnel) {
    if (validPort) {
      const localUrl = `http://127.0.0.1:${portNum}`;
      const link = createExternalLink(localUrl, 'tunnel-row-link');
      link.title = localUrl;
      link.appendChild(createGlobeIcon());

      const host = document.createElement('bdi');
      host.className = 'tunnel-host';
      host.textContent = `127.0.0.1:${portNum}`;

      const arrow = document.createElement('span');
      arrow.className = 'tunnel-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';

      link.append(host, arrow);
      return link;
    }

    const empty = document.createElement('span');
    empty.className = 'tunnel-empty';
    empty.textContent = '—';
    return empty;
  }

  const link = createExternalLink(`https://${safeTunnel}`, 'tunnel-row-link');
  link.title = `https://${safeTunnel}`;
  link.appendChild(createGlobeIcon());

  const host = document.createElement('bdi');
  host.className = 'tunnel-host';
  host.textContent = safeTunnel;

  const arrow = document.createElement('span');
  arrow.className = 'tunnel-arrow';
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '↗';

  link.append(host, arrow);
  return link;
}

function renderGridView(data) {
  const grid = document.createElement('div');
  grid.className = 'services-grid';
  const fragment = document.createDocumentFragment();

  for (const p of data) {
    const isOnline = p.status === 'online';
    const portNum = Number.isInteger(Number(p.port)) ? Number(p.port) : 0;
    const validPort = portNum >= 1 && portNum <= 65535;
    const safeTunnel = sanitizeTunnelHost(p.tunnel);
    const safeRepoUrl =
      p.github && p.github !== 'Local Only' ? sanitizeHttpUrl(p.github) : null;
    const isLocalScope = p.scope === 'machine-local';
    const serviceName = String(p.name || 'unnamed');

    const card = document.createElement('article');
    card.className = isOnline ? 'service-card card-online' : 'service-card card-offline';

    // Header row
    const header = document.createElement('div');
    header.className = 'card-header';

    const identity = document.createElement('div');
    identity.className = 'card-identity';

    const dot = document.createElement('span');
    dot.className = isOnline ? 'status-dot is-online' : 'status-dot is-offline';
    dot.title = isOnline ? 'Online' : 'Offline';
    dot.setAttribute('aria-hidden', 'true');

    const statusSr = document.createElement('span');
    statusSr.className = 'sr-only';
    statusSr.textContent = isOnline ? 'Online: ' : 'Offline: ';

    const nameEl = document.createElement('bdi');
    nameEl.className = 'service-name';
    nameEl.textContent = serviceName;
    nameEl.title = serviceName;

    identity.append(dot, statusSr, nameEl);

    if (isLocalScope) {
      const localTag = document.createElement('span');
      localTag.className = 'local-badge';
      localTag.textContent = 'local';
      identity.appendChild(localTag);
    }

    header.append(identity, createPortPill(portNum, validPort));

    // Middle row
    const body = document.createElement('div');
    body.className = 'card-body';
    body.appendChild(createTunnelElement(safeTunnel, portNum, validPort));

    // Footer row
    const primaryAction = createPrimaryAction(p, portNum, validPort, safeTunnel);
    if (safeRepoUrl || primaryAction) {
      const footer = document.createElement('div');
      footer.className = 'card-footer';

      const footerLeft = document.createElement('div');
      footerLeft.className = 'card-footer-left';
      if (safeRepoUrl) {
        const repoLink = createExternalLink(safeRepoUrl, 'repo-link');
        repoLink.title = safeRepoUrl;
        repoLink.setAttribute('aria-label', `GitHub repository for ${serviceName}`);
        repoLink.appendChild(createGitHubIcon());
        const repoText = document.createElement('span');
        repoText.textContent = 'GitHub ↗';
        repoLink.appendChild(repoText);
        footerLeft.appendChild(repoLink);
      }

      footer.appendChild(footerLeft);

      if (primaryAction) {
        footer.appendChild(primaryAction);
      }

      card.append(header, body, footer);
    } else {
      card.append(header, body);
    }
    fragment.appendChild(card);
  }

  grid.appendChild(fragment);
  listEl.appendChild(grid);
}

function renderTableView(data) {
  const panel = document.createElement('div');
  panel.className = 'table-panel';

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
    const isLocalScope = p.scope === 'machine-local';
    const serviceName = String(p.name || 'unnamed');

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

    const nameEl = document.createElement('bdi');
    nameEl.className = 'service-name';
    nameEl.textContent = serviceName;
    nameEl.title = serviceName;

    serviceCell.append(dot, statusSr, nameEl);

    if (isLocalScope) {
      const localTag = document.createElement('span');
      localTag.className = 'local-badge';
      localTag.textContent = 'local';
      serviceCell.appendChild(localTag);
    }

    tdService.appendChild(serviceCell);

    // Port cell
    const tdPort = document.createElement('td');
    tdPort.className = 'td-port';
    tdPort.appendChild(createPortPill(portNum, validPort));

    // Tunnel cell
    const tdTunnel = document.createElement('td');
    tdTunnel.className = safeTunnel || validPort ? 'td-tunnel' : 'td-tunnel is-empty';
    tdTunnel.appendChild(createTunnelElement(safeTunnel, portNum, validPort));

    // Actions cell
    const tdActions = document.createElement('td');
    tdActions.className = 'td-actions';

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'actions-cell';

    if (safeRepoUrl) {
      const ghLink = createExternalLink(safeRepoUrl, 'action-icon-link');
      ghLink.setAttribute('aria-label', `GitHub repository for ${serviceName}`);
      ghLink.title = safeRepoUrl;
      ghLink.appendChild(createGitHubIcon());
      actionsWrap.appendChild(ghLink);
    }

    const primaryAction = createPrimaryAction(p, portNum, validPort, safeTunnel);
    if (primaryAction) {
      actionsWrap.appendChild(primaryAction);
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
  panel.appendChild(table);
  listEl.appendChild(panel);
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
      ? `No services match “${searchInput.value.trim()}” in the current view.`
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

  clearElement(listEl);

  if (activeView === 'table') {
    renderTableView(data);
  } else {
    renderGridView(data);
  }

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
        : 'Rate limit reached. Wait a moment and retry.';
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
    updateMetrics();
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

// Event Listeners

themeToggle.addEventListener('click', () => {
  const current = rootEl.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = current === 'light' ? 'dark' : 'light';
  applyTheme(next);
  writeStorage(STORAGE_THEME_KEY, next);
});

sortToggle.addEventListener('click', () => {
  activeSort = activeSort === 'online' ? 'port' : 'online';
  writeStorage(STORAGE_SORT_KEY, activeSort);
  applySortControl();
  if (hasLoadedOnce) {
    applyFilter();
  }
});

viewGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.view-btn');
  if (!btn || !btn.dataset.view || btn.dataset.view === activeView) {
    return;
  }
  activeView = btn.dataset.view === 'table' ? 'table' : 'grid';
  writeStorage(STORAGE_VIEW_KEY, activeView);
  applyViewControl();
  if (hasLoadedOnce) {
    applyFilter();
  }
});

for (const card of kpiCards) {
  card.addEventListener('click', () => {
    const target = card.dataset.kpiFilter;
    if (!target) {
      return;
    }
    setActiveFilter(activeFilter === target ? 'all' : target);
  });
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
  loginSubmit.textContent = 'Unlocking…';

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

// Initialize persisted UI preferences & load data
applyTheme(readStorage(STORAGE_THEME_KEY) || 'dark');
applySortControl();
applyViewControl();
syncFilterHighlights();
fetchPorts();
