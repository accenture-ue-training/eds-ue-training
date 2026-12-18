import { createOptimizedPicture } from '../../scripts/aem.js';

const SITE_ROOT = '/content/eds-ue-training'; // adjust if your content root differs
const PREVIEW_ORIGIN = 'https://main--eds-ue-training--accenture-ue-training.aem.page';
const DEFAULT_PAGE_SIZE = 6;
const MAX_ROWS = 1000;
const SEARCH_DEBOUNCE_MS = 250;
const DEFAULT_SORT = 'title-asc';

// Case-insensitive, numeric-aware comparison (avoids "lowercase sorts last" surprises)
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

/** Block rows follow the model field order: source, category, limit, pageSize */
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

async function fetchRows(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to load ${url} (${resp.status})`);
  const json = await resp.json();
  return (json.data || [])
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
  return el('span', { class: 'product-listing-placeholder', 'aria-hidden': 'true' },
    title.charAt(0).toUpperCase());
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
  if (/^(https?:\/\/|\/)/i.test(item.link)) {
    body.append(el('a', { class: 'product-listing-link', href: item.link },
      'Learn more', el('span', { class: 'sr-only' }, ` about ${item.title}`)));
  }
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

function buildPageButton(label, page, { current = false, disabled = false, aria } = {}) {
  const btn = el('button', {
    type: 'button',
    class: `product-listing-page${current ? ' is-current' : ''}`,
    'data-page': page,
    'aria-label': aria,
    'aria-current': current ? 'page' : undefined,
  }, label);
  btn.disabled = disabled;
  return btn;
}

function buildPagination(current, total) {
  const nodes = [buildPageButton('Previous', current - 1, {
    disabled: current === 1, aria: 'Previous page',
  })];
  getPageNumbers(current, total).forEach((n) => {
    if (n === '…') {
      nodes.push(el('span', { class: 'product-listing-ellipsis', 'aria-hidden': 'true' }, n));
    } else {
      nodes.push(buildPageButton(String(n), n, { current: n === current, aria: `Page ${n}` }));
    }
  });
  nodes.push(buildPageButton('Next', current + 1, {
    disabled: current === total, aria: 'Next page',
  }));
  return nodes;
}

function buildSelect(id, label, options) {
  const select = el('select', { id });
  options.forEach(({ value, text }) => select.append(el('option', { value }, text)));
  return {
    select,
    wrapper: el('div', { class: 'product-listing-field' }, el('label', { for: id }, label), select),
  };
}

export default async function decorate(block) {
  const config = readConfig(block);
  block.textContent = '';

  if (!config.source) {
    block.append(el('p', { class: 'product-listing-message' }, 'Select a spreadsheet to list products.'));
    return;
  }

  let items;
  try {
    items = await fetchRows(toJsonUrl(config.source));
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('product-listing:', e);
    block.append(el('p', { class: 'product-listing-message' }, 'Products could not be loaded.'));
    return;
  }

  if (config.limit > 0) items = items.slice(0, config.limit);
  if (config.category) {
    items = items.filter((i) => i.category.toLowerCase() === config.category.toLowerCase());
  }

  const categories = [...new Set(items.map((i) => i.category).filter(Boolean))]
    .sort(collator.compare);
  const state = {
    q: '', category: '', sort: DEFAULT_SORT, page: 1, pageSize: config.pageSize,
  };

  // --- controls ---
  const searchId = `pl-search-${Math.random().toString(36).slice(2, 8)}`;
  const search = el('input', {
    id: searchId, type: 'search', placeholder: 'Search products…', autocomplete: 'off',
  });
  const toolbar = el('div', { class: 'product-listing-toolbar' },
    el('div', { class: 'product-listing-field product-listing-search' },
      el('label', { for: searchId }, 'Search'), search));

  let categorySelect;
  if (!config.category && categories.length > 1) {
    const cat = buildSelect(`${searchId}-cat`, 'Category', [
      { value: '', text: 'All categories' },
      ...categories.map((c) => ({ value: c, text: c })),
    ]);
    categorySelect = cat.select;
    toolbar.append(cat.wrapper);
  }

  const sortField = buildSelect(`${searchId}-sort`, 'Sort by',
    SORTS.map((s) => ({ value: s.value, text: s.label })));
  toolbar.append(sortField.wrapper);

  const reset = el('button', { type: 'button', class: 'product-listing-reset' }, 'Clear filters');
  reset.hidden = true;
  toolbar.append(reset);

  const status = el('p', { class: 'product-listing-status', role: 'status', 'aria-live': 'polite' });
  const grid = el('ul', { class: 'product-listing-grid' });
  const pagination = el('nav', { class: 'product-listing-pagination', 'aria-label': 'Pagination' });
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
    Object.assign(state, {
      q: '', category: '', sort: DEFAULT_SORT, page: 1,
    });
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
