'use strict';

let projects = [];

const listEl = document.getElementById('port-list');
const refreshBtn = document.getElementById('refresh-btn');
const searchInput = document.getElementById('search-input');
const loginOverlay = document.getElementById('login-overlay');
const loginForm = document.getElementById('login-form');
const loginTokenInput = document.getElementById('login-token');
const loginError = document.getElementById('login-error');

const RFC1123_HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function clearElement(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function showMessage(className, text) {
  clearElement(listEl);
  const p = document.createElement('p');
  p.className = className;
  p.textContent = text;
  listEl.appendChild(p);
}

function showLoginOverlay(errorText) {
  projects = [];
  clearElement(listEl);
  loginOverlay.hidden = false;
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
  loginError.textContent = '';
  loginError.hidden = true;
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

function createExternalLink(href, label, extraStyle) {
  const a = document.createElement('a');
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  if (extraStyle) {
    Object.assign(a.style, extraStyle);
  }
  return a;
}

function applyFilter() {
  const term = searchInput.value.trim().toLowerCase();
  if (!term) {
    renderProjects(projects);
    return;
  }
  const filtered = projects.filter(
    (p) =>
      String(p.name || '').toLowerCase().includes(term) ||
      String(p.port || '').includes(term) ||
      (p.tunnel && String(p.tunnel).toLowerCase().includes(term))
  );
  renderProjects(filtered);
}

async function fetchPorts() {
  showMessage('loading', 'Fetching data from local server...');

  try {
    const resp = await fetch('/api/ports', { credentials: 'same-origin' });
    if (resp.status === 401) {
      showLoginOverlay();
      return;
    }
    if (resp.status === 403) {
      hideLoginOverlay();
      showMessage('error', 'Server authentication token is not configured for remote access.');
      return;
    }
    if (resp.status === 429) {
      showMessage('error', 'Rate limit reached. Please wait a moment and retry.');
      return;
    }
    if (!resp.ok) {
      throw new Error('Failed to fetch ports from local server.');
    }

    hideLoginOverlay();
    const data = await resp.json();
    projects = Array.isArray(data.ports) ? data.ports : [];
    applyFilter();
  } catch (err) {
    showMessage('error', err instanceof Error ? err.message : 'Unexpected error');
  }
}

function renderProjects(data) {
  if (data.length === 0) {
    showMessage('empty', 'No projects managed yet.');
    return;
  }

  clearElement(listEl);
  const fragment = document.createDocumentFragment();

  for (const p of data) {
    const isOnline = p.status === 'online';
    const statusClass = isOnline ? 'status-online' : 'status-offline';
    const portNum = Number.isInteger(Number(p.port)) ? Number(p.port) : 0;

    const card = document.createElement('div');
    card.className = `port-card ${statusClass}`;

    const header = document.createElement('div');
    header.className = 'card-header';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'project-name';
    nameSpan.textContent = String(p.name || '');

    const portBadge = document.createElement('span');
    portBadge.className = 'port-badge';
    portBadge.textContent = String(portNum);

    header.append(nameSpan, portBadge);

    const body = document.createElement('div');
    body.className = 'card-body';

    const statusEl = document.createElement('div');
    statusEl.className = `status-indicator ${statusClass}`;
    statusEl.textContent = isOnline ? '● ONLINE' : '○ OFFLINE';

    const scopeEl = document.createElement('div');
    scopeEl.className = 'scope-tag';
    scopeEl.style.fontSize = '0.8rem';
    scopeEl.style.color = '#888';
    scopeEl.style.marginBottom = '4px';
    scopeEl.textContent = String(p.scope || 'canonical-global');

    const githubEl = document.createElement('div');
    githubEl.className = 'github-link';
    const safeRepoUrl = p.github && p.github !== 'Local Only' ? sanitizeHttpUrl(p.github) : null;
    if (safeRepoUrl) {
      githubEl.appendChild(createExternalLink(safeRepoUrl, 'View on GitHub'));
    } else {
      const localSpan = document.createElement('span');
      localSpan.textContent = 'Local Only';
      githubEl.appendChild(localSpan);
    }

    body.append(statusEl, scopeEl, githubEl);

    const safeTunnel = sanitizeTunnelHost(p.tunnel);
    if (safeTunnel) {
      const tunnelEl = document.createElement('div');
      tunnelEl.className = 'tunnel-link';
      tunnelEl.style.marginTop = '6px';
      tunnelEl.appendChild(
        createExternalLink(`https://${safeTunnel}`, `🔗 ${safeTunnel}`, {
          color: '#64b5f6',
          textDecoration: 'none',
        })
      );
      body.appendChild(tunnelEl);
    }

    const footer = document.createElement('div');
    footer.className = 'card-footer';
    if (portNum >= 1 && portNum <= 65535) {
      const openLink = createExternalLink(`http://localhost:${portNum}`, 'Open Local', {
        textAlign: 'center',
        textDecoration: 'none',
        display: 'inline-block',
      });
      openLink.className = 'ping-btn';
      footer.appendChild(openLink);
    }

    card.append(header, body, footer);
    fragment.appendChild(card);
  }

  listEl.appendChild(fragment);
}

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const token = loginTokenInput.value.trim();
  if (!token) {
    return;
  }
  loginError.hidden = true;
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
    loginError.textContent = 'Invalid access token.';
    loginError.hidden = false;
    loginTokenInput.select();
  } catch {
    loginError.textContent = 'Network error while unlocking.';
    loginError.hidden = false;
  }
});

searchInput.addEventListener('input', applyFilter);
refreshBtn.addEventListener('click', fetchPorts);

fetchPorts();
