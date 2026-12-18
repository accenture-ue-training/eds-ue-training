import { createOptimizedPicture } from '../../scripts/aem.js';

const SITE_ROOT = '/content/eds-ue-training'; // adjust if your content root differs

/** Convert an authored link/path to the published sheet JSON URL */
function toJsonUrl(value, limit) {
  const { pathname } = new URL(value, window.location.origin);
  const clean = pathname
    .replace(/\.(html|json)$/, '')
    .replace(new RegExp(`^${SITE_ROOT}`), '');
  return `${clean}.json?limit=${limit || 1000}`;
}

async function fetchRows(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load ${url} (${resp.status})`);
  const json = await resp.json();
  // drop empty rows (like the blank last row in your sheet)
  return (json.data || []).filter((row) => row.title && row.title.trim());
}

function buildCard(row) {
  const li = document.createElement('li');
  li.dataset.category = (row.category || '').toLowerCase();

  if (row.image && row.image.startsWith('/')) {
    const imgWrap = document.createElement('div');
    imgWrap.className = 'product-listing-image';
    imgWrap.append(createOptimizedPicture(row.image, row.title, false, [{ width: '600' }]));
    li.append(imgWrap);
  }

  const body = document.createElement('div');
  body.className = 'product-listing-body';

  if (row.category) {
    const tag = document.createElement('span');
    tag.className = 'product-listing-tag';
    tag.textContent = row.category;
    body.append(tag);
  }

  const h3 = document.createElement('h3');
  if (row.link) {
    const a = document.createElement('a');
    a.href = row.link;
    a.textContent = row.title;
    h3.append(a);
  } else {
    h3.textContent = row.title;
  }
  body.append(h3);

  if (row.description) {
    const p = document.createElement('p');
    p.textContent = row.description;
    body.append(p);
  }

  li.append(body);
  return li;
}

function buildFilters(rows, list) {
  const categories = [...new Set(rows.map((r) => (r.category || '').trim()).filter(Boolean))];
  if (categories.length < 2) return null;

  const bar = document.createElement('div');
  bar.className = 'product-listing-filters';

  ['all', ...categories].forEach((cat, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = cat;
    btn.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
    btn.addEventListener('click', () => {
      bar.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      btn.setAttribute('aria-pressed', 'true');
      list.querySelectorAll('li').forEach((li) => {
        li.hidden = cat !== 'all' && li.dataset.category !== cat.toLowerCase();
      });
    });
    bar.append(btn);
  });
  return bar;
}

export default async function decorate(block) {
  // Field order follows the model: source, category, limit
  const [sourceRow, categoryRow, limitRow] = [...block.children];
  const source = sourceRow?.querySelector('a')?.getAttribute('href')
    || sourceRow?.textContent.trim();
  const presetCategory = categoryRow?.textContent.trim().toLowerCase();
  const limit = parseInt(limitRow?.textContent.trim(), 10) || 0;

  if (!source) {
    block.textContent = '';
    return;
  }

  block.textContent = '';

  try {
    let rows = await fetchRows(toJsonUrl(source));
    if (presetCategory) {
      rows = rows.filter((r) => (r.category || '').toLowerCase() === presetCategory);
    }
    if (limit) rows = rows.slice(0, limit);

    const list = document.createElement('ul');
    list.className = 'product-listing-cards';
    rows.forEach((row) => list.append(buildCard(row)));

    const filters = presetCategory ? null : buildFilters(rows, list);
    if (filters) block.append(filters);
    block.append(list);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e);
    block.textContent = 'Unable to load listing.';
  }
}
