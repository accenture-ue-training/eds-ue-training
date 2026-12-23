import { createOptimizedPicture } from '../../scripts/aem.js';

const SITE_ROOT = '/content/eds-ue-training'; // adjust if your content root differs
const PREVIEW_ORIGIN = 'https://main--eds-ue-training--accenture-ue-training.aem.page';
const DEFAULT_SHEET_NAME = 'products'; // used when no sheet name is authored
const DEFAULT_PAGE_SIZE = 6;
const MAX_ROWS = 1000;
const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_SORT = 'title-asc';

// Case-insensitive, numeric-aware comparison
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const SORTS = [
  {
    value: 'title-asc',
    label: 'Title (A–Z)',
    compare: (a, b) => collator.compare(a.title, b.title),
  },
  {
    value: 'title-desc',
    label: 'Title (Z–A)',
    compare: (a, b) => collator.compare(b.title, a.title),
  },
  {
    value: 'category-asc',
    label: 'Category (A–Z)',
    compare: (a, b) => collator.compare(a.category, b.category)
      || collator.compare(a.title, b.title),
  },
];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    if (key === 'class') node.className = value;
    else node.setAttribute(key, value);
  });
  node.append(...children);
  return node;
}

/** Block rows follow the model field order: source, category, limit, pageSize, sheet */
function readConfig(block) {
  const rows = [...block.children];
  const text = (i) => (rows[i] ? rows[i].textContent.trim() : '');
  const link = rows[0] ? rows[0].querySelector('a') : null;
  const pageSize = parseInt(text(3), 10);
  const limit = parseInt(text(2), 10);
  return {
    source: link ? (link.getAttribute('href') || link.textContent.trim()) : text(0),
    category: text(1),
    limit: Number.isNaN(limit) ? 0 : limit,
    pageSize: pageSize > 0 ? pageSize : DEFAULT_PAGE_SIZE,
    sheet: text(4) || DEFAULT_SHEET_NAME,
  };
}

/** Convert an authored link/path to the published sheet JSON URL */
function toJsonUrl(value) {
  const { pathname } = new URL(value, window.location.origin);
  const clean = pathname
    .replace(/\.(html|json)$/, '')
    .replace(new RegExp(`^${SITE_ROOT}`), '');
  // Inside Universal Editor (author host) the sheet is read from the preview host
  const origin = window.location.hostname.includes('adobeaemcloud.com') ? PREVIEW_ORIGIN : '';
  return `${origin}${clean}.json?limit=${MAX_ROWS}`;
}

/**
 * Single-tab sheet: { data: [...] }
 * Multi-tab sheet:  { ':type': 'multi-sheet', ':names': [...], products: { data: [...] }, ... }
 */
function getSheetRows(json, sheetName) {
  if (Array.isArray(json.data)) return json.data;
  const sheet = json[sheetName];
  if (sheet && Array.isArray(sheet.data)) return sheet.data;
  const available = (json[':names'] || []).join(', ') || 'none';
  throw new Error(`Sheet "${sheetName}" not found. Available sheets: ${available}`);
}

async function fetchRows(url, sheetName) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load ${url} (${resp.status})`);
  const json = await resp.json();
  return getSheetRows(json, sheetName)
    .map((row) => ({
      title: (row.title || '').trim(),
      description: (row.description || '').trim(),
      image: (row.image || '').trim(),
      link: (row.link || '').trim(),
      category: (row.category || '').trim(),
    }))
    .filter((row) => row.title); // drops blank rows
}

function buildPlaceholder(title) {
  const props = { class: 'product-listing-placeholder', 'aria-hidden': 'true' };
  const letter = title.charAt(0).toUpperCase();
  return el('span', props, letter);
}

function buildLink(item) {
  const hint = el('span', { class: 'sr-only' }, ` about ${item.title}`);
  const props = { class: 'product-listing-link', href: item.link };
  return el('a', props, 'Learn more', hint);
}

function buildCard(item) {
  const media = el('div', { class: 'product-listing-card-image' });
  if (item.image) {
    const picture = createOptimizedPicture(item.image, item.title, false, [{ width: '600' }]);
    picture.querySelector('img').addEventListener('error', () => {
      media.replaceChildren(buildPlaceholder(item.title));
    }, { once: true });
    media.append(picture);
  } else {
    media.append(buildPlaceholder(item.title));
  }

  const body = el('div', { class: 'product-listing-card-body' });
  if (item.category) body.append(el('span', { class: 'product-listing-badge' }, item.category));
  body.append(el('h3', {}, item.title));
  if (item.description) body.append(el('p', {}, item.description));
  if (/^(https?:\/\/|\/)/i.test(item.link)) body.append(buildLink(item));
  return el('li', { class: 'product-listing-card' }, media, body);
}

/** e.g. current 5 of 12 -> [1, '…', 4, 5, 6, '…', 12] */
function getPageNumbers(current, total) {
  const nums = [...new Set([1, total, current - 1, current, current + 1])]
    .filter((n) => n >= 1 && n <= total)
    .sort((a, b) => a - b);
  const out = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push('…');
    out.push(n);
  });
  return out;
}

function buildPageButton(label, page, opts = {}) {
  const { current = false, disabled = false, aria } = opts;
  const props = {
    type: 'button',
    class: `product-listing-page${current ? ' is-current' : ''}`,
    'data-page': page,
    'aria-label': aria,
    'aria-current': current ? 'page' : undefined,
  };
  const btn = el('button', props, label);
  btn.disabled = disabled;
  return btn;
}

function buildPagination(current, total) {
  const nodes = [];
  const prevOpts = { disabled: current === 1, aria: 'Previous page' };
  nodes.push(buildPageButton('Previous', current - 1, prevOpts));
  getPageNumbers(current, total).forEach((n) => {
    if (n === '…') {
      nodes.push(el('span', { class: 'product-listing-ellipsis', 'aria-hidden': 'true' }, n));
    } else {
      const opts = { current: n === current, aria: `Page ${n}` };
      nodes.push(buildPageButton(String(n), n, opts));
    }
  });
  const nextOpts = { disabled: current === total, aria: 'Next page' };
  nodes.push(buildPageButton('Next', current + 1, nextOpts));
  return nodes;
}

function buildSelect(id, label, options) {
  const select = el('select', { id });
  options.forEach((opt) => select.append(el('option', { value: opt.value }, opt.text)));
  const labelEl = el('label', { for: id }, label);
  const wrapper = el('div', { class: 'product-listing-field' }, labelEl, select);
  return { select, wrapper };
}

export default async function decorate(block) {
  const config = readConfig(block);
  block.textContent = '';

  if (!config.source) {
    const msg = 'Select a spreadsheet to list products.';
    block.append(el('p', { class: 'product-listing-message' }, msg));
    return;
  }

  let items;
  try {
    items = await fetchRows(toJsonUrl(config.source), config.sheet);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('product-listing:', e);
    const msg = 'Products could not be loaded.';
    block.append(el('p', { class: 'product-listing-message' }, msg));
    return;
  }

  if (config.limit > 0) items = items.slice(0, config.limit);
  if (config.category) {
    items = items.filter((i) => i.category.toLowerCase() === config.category.toLowerCase());
  }

  const categories = [...new Set(items.map((i) => i.category).filter(Boolean))]
    .sort(collator.compare);
  const state = {
    q: '',
    category: '',
    sort: DEFAULT_SORT,
    page: 1,
    pageSize: config.pageSize,
  };

  // --- controls ---
  const searchId = `pl-search-${Math.random().toString(36).slice(2, 8)}`;
  const searchProps = {
    id: searchId,
    type: 'search',
    placeholder: 'Search products…',
    autocomplete: 'off',
  };
  const search = el('input', searchProps);
  const searchLabel = el('label', { for: searchId }, 'Search');
  const searchField = el('div', { class: 'product-listing-field product-listing-search' });
  searchField.append(searchLabel, search);
  const toolbar = el('div', { class: 'product-listing-toolbar' });
  toolbar.append(searchField);

  let categorySelect;
  if (!config.category && categories.length > 1) {
    const catOptions = [{ value: '', text: 'All categories' }];
    categories.forEach((c) => catOptions.push({ value: c, text: c }));
    const cat = buildSelect(`${searchId}-cat`, 'Category', catOptions);
    categorySelect = cat.select;
    toolbar.append(cat.wrapper);
  }

  const sortOptions = SORTS.map((s) => ({ value: s.value, text: s.label }));
  const sortField = buildSelect(`${searchId}-sort`, 'Sort by', sortOptions);
  toolbar.append(sortField.wrapper);

  const reset = el('button', { type: 'button', class: 'product-listing-reset' }, 'Clear filters');
  reset.hidden = true;
  toolbar.append(reset);

  const statusProps = { class: 'product-listing-status', role: 'status', 'aria-live': 'polite' };
  const status = el('p', statusProps);
  const grid = el('ul', { class: 'product-listing-grid' });
  const navProps = { class: 'product-listing-pagination', 'aria-label': 'Pagination' };
  const pagination = el('nav', navProps);
  block.append(toolbar, status, grid, pagination);

  // --- filter + sort + paginate ---
  function getResults() {
    const q = state.q.toLowerCase();
    const { compare } = SORTS.find((s) => s.value === state.sort);
    return items
      .filter((i) => !state.category || i.category === state.category)
      .filter((i) => !q || `${i.title} ${i.description} ${i.category}`.toLowerCase().includes(q))
      .sort(compare);
  }

  function render() {
    const results = getResults();
    const totalPages = Math.max(1, Math.ceil(results.length / state.pageSize));
    state.page = Math.min(Math.max(state.page, 1), totalPages);
    const start = (state.page - 1) * state.pageSize;
    const pageItems = results.slice(start, start + state.pageSize);

    grid.replaceChildren(...pageItems.map(buildCard));
    status.textContent = results.length
      ? `Showing ${start + 1}–${start + pageItems.length} of ${results.length} products`
      : 'No products match your filters.';
    pagination.replaceChildren(...buildPagination(state.page, totalPages));
    pagination.hidden = totalPages <= 1;
    reset.hidden = !(state.q || state.category || state.sort !== DEFAULT_SORT);
  }

  // --- events ---
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.q = search.value.trim();
      state.page = 1;
      render();
    }, SEARCH_DEBOUNCE_MS);
  });

  if (categorySelect) {
    categorySelect.addEventListener('change', () => {
      state.category = categorySelect.value;
      state.page = 1;
      render();
    });
  }

  sortField.select.addEventListener('change', () => {
    state.sort = sortField.select.value;
    state.page = 1;
    render();
  });

  reset.addEventListener('click', () => {
    state.q = '';
    state.category = '';
    state.sort = DEFAULT_SORT;
    state.page = 1;
    search.value = '';
    if (categorySelect) categorySelect.value = '';
    sortField.select.value = DEFAULT_SORT;
    render();
  });

  pagination.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-page]');
    if (!btn || btn.disabled) return;
    state.page = parseInt(btn.dataset.page, 10);
    render();
    block.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  render();
}
