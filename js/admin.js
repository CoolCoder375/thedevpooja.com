// DevPooja Admin Panel
// Products, orders and customers for the shop owner. Talks to the Apps Script
// backend (scripts/Code.gs + Admin.gs). Every write carries the admin's Google
// ID token, which the backend verifies. With an older backend that doesn't know
// the admin actions yet, reads fall back to the public Sheets API and photos to
// a device-stored ImgBB key, so the panel keeps working during the switch.
(function () {
    'use strict';

    // ── helpers ────────────────────────────────────────────────────────
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
    const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const rupee = (n) => '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
    const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
    const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'group';
    const fmtDate = (d, withYear) => {
        const x = new Date(d);
        if (isNaN(x)) return esc(d);
        return x.toLocaleDateString('en-IN', withYear ? { day: '2-digit', month: 'short', year: 'numeric' } : { day: '2-digit', month: 'short' });
    };

    const CATS = {
        'incense': 'Incense & Dhoop',
        'diyas': 'Diyas & Lamps',
        'pooja-items': 'Pooja Items',
        'idols': 'Idols & Statues',
        'coconuts': 'Coconuts & Fruits',
        'garlands': 'Garlands & Flowers'
    };
    const catName = (c) => CATS[c] || c || '—';
    const STATUSES = ['Pending', 'Paid', 'Confirmed', 'Shipped', 'Delivered', 'Cancelled'];
    const STATUS_BADGE = { Pending: 'warn', Paid: 'info', Confirmed: 'info', Shipped: 'gold', Delivered: 'ok', Cancelled: 'bad' };
    const LOW = 5;
    const MAX_PHOTOS = 5;

    const state = {
        products: [],
        orders: [],
        ordersLoaded: false,
        backendAdmin: null,     // true: backend knows admin actions; false: old backend
        imgbbOnServer: false,
        perPage: Number(localStorage.getItem('admin_per_page')) || 10,
        page: { products: 1, orders: 1, customers: 1 }
    };

    function toast(msg, isError) {
        const t = $('#toast');
        t.textContent = msg;
        t.classList.toggle('is-error', !!isError);
        t.hidden = false;
        clearTimeout(toast.t);
        toast.t = setTimeout(() => { t.hidden = true; }, isError ? 6000 : 3000);
    }
    function busy(btn, on) { if (!btn) return; btn.classList.toggle('is-busy', on); btn.disabled = on; }

    // ── auth ───────────────────────────────────────────────────────────
    const TOKEN_KEY = 'adminIdToken';
    function jwt(t) {
        try {
            const b = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
            return JSON.parse(decodeURIComponent(atob(b).split('').map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join('')));
        } catch (e) { return null; }
    }
    const cfg = (name) => { try { return { ADMIN_AUTH_CONFIG, SHEETS_CONFIG }[name]; } catch (e) { return undefined; } };   // config.js uses top-level const (not on window)
    const allowedEmails = () => ((cfg('ADMIN_AUTH_CONFIG') || {}).allowedEmails || []).map((e) => e.toLowerCase());
    const tokenOk = (t) => { const p = t && jwt(t); return !!(p && p.exp * 1000 > Date.now() + 60000); };
    const me = () => jwt(sessionStorage.getItem(TOKEN_KEY) || '') || {};

    let gisReady = null;
    function whenGis() {
        if (!gisReady) gisReady = new Promise((res) => {
            (function wait() {
                if (window.google && google.accounts && google.accounts.id) {
                    google.accounts.id.initialize({ client_id: ADMIN_AUTH_CONFIG.clientId, callback: onCredential, auto_select: true });
                    res();
                } else setTimeout(wait, 100);
            })();
        });
        return gisReady;
    }
    function renderGButton(el) {
        whenGis().then(() => google.accounts.id.renderButton(el, { theme: 'outline', size: 'large', width: 280, text: 'signin_with', shape: 'pill' }));
    }

    let reauthWaiters = [];
    function onCredential(resp) {
        const p = jwt(resp.credential);
        const email = p && p.email ? p.email.toLowerCase() : '';
        if (!email || !allowedEmails().includes(email)) {
            const box = reauthWaiters.length ? null : $('#loginError');
            if (box) { box.textContent = `"${email || 'This account'}" is not allowed to use the admin panel.`; box.hidden = false; }
            else toast(`"${email}" is not an admin account`, true);
            google.accounts.id.disableAutoSelect();
            return;
        }
        sessionStorage.setItem(TOKEN_KEY, resp.credential);
        if (reauthWaiters.length) {
            $('#reauth').hidden = true;
            reauthWaiters.splice(0).forEach((r) => r());
        } else enterApp();
    }
    function reauth() {
        return new Promise((resolve) => {
            reauthWaiters.push(resolve);
            if (reauthWaiters.length > 1) return;
            $('#reauth').hidden = false;
            $('#reauthBtn').innerHTML = '';
            renderGButton($('#reauthBtn'));
            whenGis().then(() => google.accounts.id.prompt());
        });
    }
    function logout() {
        sessionStorage.removeItem(TOKEN_KEY);
        if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
        location.hash = '';
        location.reload();
    }

    // ── backend ────────────────────────────────────────────────────────
    async function api(action, payload, retried) {
        const url = (cfg('SHEETS_CONFIG') || {}).appsScriptUrl;
        if (!url) throw new Error('Apps Script URL missing in js/config.js');
        if (!tokenOk(sessionStorage.getItem(TOKEN_KEY))) await reauth();
        let res, json;
        try {
            res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },   // simple request: no CORS preflight
                body: JSON.stringify(Object.assign({ action: action, idToken: sessionStorage.getItem(TOKEN_KEY) }, payload || {}))
            });
            json = await res.json();
        } catch (e) {
            throw new Error('Could not reach the backend. Check your internet and try again.');
        }
        if (json && json.success) return json.data;
        const msg = String((json && json.error) || 'Unknown error').replace(/^(Error:\s*)+/, '');
        if (!retried && /^AUTH_(EXPIRED|REQUIRED)/.test(msg)) { await reauth(); return api(action, payload, true); }
        const err = new Error(msg);
        err.oldBackend = /^Invalid action/.test(msg);
        throw err;
    }

    // ── data loading ───────────────────────────────────────────────────
    async function publicSheet(range) {
        const c = cfg('SHEETS_CONFIG') || {};
        const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${c.spreadsheetId}/values/${encodeURIComponent(range)}?key=${c.apiKey}&_=${Date.now()}`);
        const j = await r.json();
        if (j.error) throw new Error(j.error.message);
        return j.values || [];
    }
    function normProduct(p) {
        return Object.assign({ image2: '', image3: '', image4: '', image5: '', variant_group: '', variant_label: '', description: '' }, p, {
            price: Number(p.price) || 0,
            mrp: Number(p.mrp) || 0,
            quantity: parseInt(p.quantity, 10) || 0,
            featured: p.featured === true || String(p.featured).toUpperCase() === 'TRUE',
            features: Array.isArray(p.features) ? p.features : String(p.features || '').split('|').map((f) => f.trim()).filter(Boolean)
        });
    }
    async function loadProducts() {
        try {
            state.products = (await api('listProducts')).map(normProduct);
            state.backendAdmin = true;
        } catch (e) {
            if (!e.oldBackend && !/^AUTH_NOT_CONFIGURED/.test(e.message)) throw e;
            state.backendAdmin = false;
            if (/^AUTH_NOT_CONFIGURED/.test(e.message)) toast('Backend: set ADMIN_CLIENT_ID and ADMIN_EMAILS in Script Properties', true);
            const rows = await publicSheet((SHEETS_CONFIG.range || 'Products!A2:O'));
            state.products = parseSheetData({ values: rows }).map(normProduct);
        }
    }
    function parseOrderRow(r, i) {
        return {
            row: i + 2, id: r[0] || '', date: r[1] || '', customerName: r[2] || '', phone: String(r[3] || ''), email: r[4] || '',
            address: r[5] || '', items: r[6] || '', total: parseFloat(r[7]) || 0, paymentMethod: r[8] || '', paymentId: r[9] || '',
            status: r[10] || 'Pending', awb: r[11] || '', shippingStatus: r[12] || '', shippingNote: r[13] || '', trackingUrl: r[14] || ''
        };
    }
    async function loadOrders(force) {
        if (state.ordersLoaded && !force) return;
        try {
            state.orders = await api('listOrders');
        } catch (e) {
            if (!e.oldBackend && !/^AUTH_NOT_CONFIGURED/.test(e.message)) throw e;
            state.orders = (await publicSheet('Orders!A2:O')).map(parseOrderRow).filter((o) => o.id).reverse();
        }
        state.ordersLoaded = true;
        const pending = state.orders.filter((o) => o.status === 'Pending').length;
        $('#pendingBadge').textContent = pending;
        $('#pendingBadge').hidden = !pending;
    }

    // ── navigation ─────────────────────────────────────────────────────
    const TABS = ['dashboard', 'products', 'orders', 'customers', 'settings'];
    function show(tab) {
        if (!TABS.includes(tab)) tab = 'dashboard';
        $$('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
        $$('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + tab));
        if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
        window.scrollTo(0, 0);
        render(tab);
    }
    function render(tab) {
        if (tab === 'dashboard') renderDashboard();
        else if (tab === 'products') renderProducts();
        else if (tab === 'orders') withOrders(renderOrders, '#orderList');
        else if (tab === 'customers') withOrders(renderCustomers, '#customerList');
        else if (tab === 'settings') renderSettings();
    }
    function loadingHtml(text) { return `<div class="empty"><div class="big">⏳</div>${esc(text)}</div>`; }
    function withOrders(fn, listSel) {
        if (state.ordersLoaded) return fn();
        $(listSel).innerHTML = loadingHtml('Loading orders…');
        loadOrders().then(fn).catch((e) => { $(listSel).innerHTML = `<div class="empty">Could not load orders: ${esc(e.message)}</div>`; });
    }

    // ── pager ──────────────────────────────────────────────────────────
    function paginate(list, key) {
        const pages = Math.max(1, Math.ceil(list.length / state.perPage));
        state.page[key] = Math.min(Math.max(1, state.page[key]), pages);
        const start = (state.page[key] - 1) * state.perPage;
        return { items: list.slice(start, start + state.perPage), pages, start, total: list.length };
    }
    function renderPager(el, key, pg, rerender) {
        if (pg.total === 0) { el.innerHTML = ''; return; }
        const cur = state.page[key];
        const nums = [];
        for (let i = 1; i <= pg.pages; i++) {
            if (i === 1 || i === pg.pages || Math.abs(i - cur) <= 1) nums.push(i);
            else if (nums[nums.length - 1] !== '…') nums.push('…');
        }
        el.innerHTML = `
            <button data-p="${cur - 1}" ${cur === 1 ? 'disabled' : ''} aria-label="Previous page">‹</button>
            ${nums.map((n) => n === '…' ? '<span class="pager-info">…</span>' : `<button data-p="${n}" class="${n === cur ? 'active' : ''}">${n}</button>`).join('')}
            <button data-p="${cur + 1}" ${cur === pg.pages ? 'disabled' : ''} aria-label="Next page">›</button>
            <span class="pager-info">${pg.start + 1}–${Math.min(pg.start + state.perPage, pg.total)} of ${pg.total}</span>
            <select aria-label="Per page">${[10, 20, 50].map((n) => `<option value="${n}" ${n === state.perPage ? 'selected' : ''}>${n} / page</option>`).join('')}</select>`;
        el.onclick = (e) => {
            const b = e.target.closest('button[data-p]');
            if (!b || b.disabled) return;
            state.page[key] = Number(b.dataset.p);
            rerender();
            el.parentElement.scrollIntoView({ block: 'start', behavior: 'smooth' });
        };
        el.querySelector('select').onchange = (e) => {
            state.perPage = Number(e.target.value);
            localStorage.setItem('admin_per_page', state.perPage);
            state.page[key] = 1;
            rerender();
        };
    }

    // ── dashboard ──────────────────────────────────────────────────────
    function renderDashboard() {
        $('#helloName').textContent = (me().given_name || '').trim();
        const ps = state.products;
        const out = ps.filter((p) => p.quantity === 0).length;
        const low = ps.filter((p) => p.quantity > 0 && p.quantity <= LOW).length;
        const now = new Date();
        const monthOrders = state.orders.filter((o) => { const d = new Date(o.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
        const revenue = monthOrders.filter((o) => o.status !== 'Cancelled').reduce((s, o) => s + o.total, 0);
        const pending = state.orders.filter((o) => o.status === 'Pending').length;
        $('#stats').innerHTML = `
            <button class="stat" data-goto="products"><div class="stat-n">${ps.length}</div><div class="stat-l">Products</div></button>
            <button class="stat ${out ? 'is-bad' : low ? 'is-warn' : ''}" data-goto="products" data-stock="${out ? 'out' : 'low'}"><div class="stat-n">${out} / ${low}</div><div class="stat-l">Out of stock / low</div></button>
            <button class="stat ${pending ? 'is-warn' : ''}" data-goto="orders" data-status="Pending"><div class="stat-n">${state.ordersLoaded ? pending : '…'}</div><div class="stat-l">Pending orders</div></button>
            <button class="stat" data-goto="orders"><div class="stat-n">${state.ordersLoaded ? rupee(revenue) : '…'}</div><div class="stat-l">Sales this month (${monthOrders.length} orders)</div></button>`;

        const lowList = ps.filter((p) => p.quantity <= LOW).sort((a, b) => a.quantity - b.quantity).slice(0, 6);
        $('#lowStock').innerHTML = lowList.length ? lowList.map((p) => `
            <div class="mini-row">
                <img class="thumb" style="width:40px;height:40px" src="${esc(p.image)}" alt="" loading="lazy">
                <div class="grow"><div class="t">${esc(p.name)}${p.variant_label ? ' · ' + esc(p.variant_label) : ''}</div><div class="muted small">${p.quantity === 0 ? 'Out of stock' : p.quantity + ' left'}</div></div>
                ${qtyHtml(p)}
            </div>`).join('') : '<div class="empty">All products are well stocked 🙏</div>';

        if (!state.ordersLoaded) {
            $('#recentOrders').innerHTML = loadingHtml('Loading orders…');
            loadOrders().then(() => { if ($('#tab-dashboard').classList.contains('active')) renderDashboard(); })
                .catch((e) => { $('#recentOrders').innerHTML = `<div class="empty">Could not load orders: ${esc(e.message)}</div>`; });
            return;
        }
        const recent = state.orders.slice(0, 5);
        $('#recentOrders').innerHTML = recent.length ? recent.map((o) => `
            <div class="mini-row" data-order="${esc(o.id)}" style="cursor:pointer">
                <div class="grow"><div class="t">${esc(o.customerName)}</div><div class="muted small">${fmtDate(o.date)} · ${esc(o.id)}</div></div>
                <span class="price">${rupee(o.total)}</span>
                <span class="badge badge-${STATUS_BADGE[o.status] || 'muted'}">${esc(o.status)}</span>
            </div>`).join('') : '<div class="empty"><div class="big">🛒</div>No orders yet</div>';
    }

    // ── products list ──────────────────────────────────────────────────
    function qtyHtml(p) {
        return `<div class="qty" data-qty="${esc(p.id)}"><button type="button" data-q="-1" aria-label="One less">−</button><span>${p.quantity}</span><button type="button" data-q="1" aria-label="One more">＋</button></div>`;
    }
    function filteredProducts() {
        const q = $('#pSearch').value.trim().toLowerCase();
        const cat = $('#pCategory').value;
        const stock = $('#pStock').value;
        const sort = $('#pSort').value;
        let list = state.products.filter((p) => {
            if (cat && p.category !== cat) return false;
            if (stock === 'out' && p.quantity !== 0) return false;
            if (stock === 'low' && !(p.quantity <= LOW)) return false;
            if (stock === 'in' && p.quantity === 0) return false;
            if (q && !(`${p.name} ${p.variant_label} ${p.description} ${p.features.join(' ')}`.toLowerCase().includes(q))) return false;
            return true;
        });
        const by = {
            'new': (a, b) => (Number(b.id) || 0) - (Number(a.id) || 0),
            'name': (a, b) => a.name.localeCompare(b.name),
            'price-asc': (a, b) => a.price - b.price,
            'price-desc': (a, b) => b.price - a.price,
            'stock-asc': (a, b) => a.quantity - b.quantity
        }[sort];
        return list.sort(by);
    }
    function renderProducts() {
        const sel = $('#pCategory');
        if (sel.options.length === 1) {
            const cats = Array.from(new Set(Object.keys(CATS).concat(state.products.map((p) => p.category)).filter(Boolean)));
            sel.insertAdjacentHTML('beforeend', cats.map((c) => `<option value="${esc(c)}">${esc(catName(c))}</option>`).join(''));
        }
        const list = filteredProducts();
        $('#productCount').textContent = `${state.products.length} total`;
        const pg = paginate(list, 'products');
        $('#productList').innerHTML = pg.items.length ? pg.items.map((p) => {
            const cls = p.quantity === 0 ? 'is-out' : p.quantity <= LOW ? 'is-low' : '';
            const stockBadge = p.quantity === 0 ? '<span class="badge badge-bad">Out of stock</span>' : p.quantity <= LOW ? '<span class="badge badge-warn">Low</span>' : '';
            return `
            <div class="card ${cls}" data-id="${esc(p.id)}">
                <img class="thumb" src="${esc(p.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
                <div class="card-main">
                    <div class="card-title"><span class="name">${esc(p.name)}</span>${p.variant_label ? `<span class="badge badge-muted">${esc(p.variant_label)}</span>` : ''}${p.featured ? '<span class="badge badge-gold">★ Homepage</span>' : ''}</div>
                    <div class="card-meta"><span>${esc(catName(p.category))}</span>${p.variant_group ? `<span>· ${variantCount(p.variant_group)} sizes</span>` : ''}</div>
                </div>
                <div class="price">${rupee(p.price)}${p.mrp > p.price ? `<s class="muted small"> ${rupee(p.mrp)}</s>` : ''}</div>
                <div class="stock-cell">${qtyHtml(p)}${stockBadge}</div>
                <div class="card-actions">
                    <span class="spacer"></span>
                    <button class="btn btn-ghost btn-sm" data-act="edit">Edit</button>
                    <button class="btn btn-ghost btn-sm" data-act="size" title="Add another size of this product">＋ Size</button>
                    <button class="btn btn-danger-ghost btn-sm" data-act="delete" aria-label="Delete ${esc(p.name)}">Delete</button>
                </div>
            </div>`;
        }).join('') : `<div class="empty"><div class="big">📦</div>${state.products.length ? 'No products match these filters' : 'No products yet'}<br><br><button class="btn btn-primary" data-action="new-product">＋ Add product</button></div>`;
        renderPager($('#productPager'), 'products', pg, renderProducts);
    }
    const variantCount = (g) => state.products.filter((p) => p.variant_group === g).length;
    const findProduct = (id) => state.products.find((p) => String(p.id) === String(id));

    function productPayload(p) {
        return {
            name: p.name, category: p.category, price: p.price, mrp: p.mrp || '', quantity: p.quantity, description: p.description,
            features: p.features, image: p.image, featured: p.featured,
            image2: p.image2 || '', image3: p.image3 || '', image4: p.image4 || '', image5: p.image5 || '',
            variant_group: p.variant_group || '', variant_label: p.variant_label || ''
        };
    }
    function afterProductsChanged() {
        localStorage.removeItem('devpooja_products_cache');
        render(TABS.find((t) => $('#tab-' + t).classList.contains('active')));
    }

    // quick stock −/＋ : batches taps, saves after a short pause
    const pendingQty = {};
    function bumpQty(id, delta, box) {
        const p = findProduct(id);
        if (!p) return;
        const next = Math.max(0, p.quantity + (pendingQty[id] ? pendingQty[id].delta : 0) + delta);
        pendingQty[id] = pendingQty[id] || { delta: 0, timer: 0 };
        pendingQty[id].delta = next - p.quantity;
        $$(`.qty[data-qty="${CSS.escape(String(id))}"] span`).forEach((s) => { s.textContent = next; });
        clearTimeout(pendingQty[id].timer);
        pendingQty[id].timer = setTimeout(async () => {
            const d = pendingQty[id].delta;
            delete pendingQty[id];
            if (!d) return;
            const boxes = $$(`.qty[data-qty="${CSS.escape(String(id))}"]`);
            boxes.forEach((b) => b.classList.add('is-saving'));
            const updated = Object.assign({}, p, { quantity: Math.max(0, p.quantity + d) });
            try {
                await api('update', { id: p.id, data: productPayload(updated) });
                p.quantity = updated.quantity;
                toast(`${p.name}: stock ${p.quantity}`);
            } catch (e) {
                toast('Stock not saved: ' + e.message, true);
            }
            afterProductsChanged();
        }, 900);
    }

    async function deleteProduct(id) {
        const p = findProduct(id);
        if (!p || !confirm(`Delete "${p.name}${p.variant_label ? ' · ' + p.variant_label : ''}"?\nThis can't be undone.`)) return false;
        try {
            await api('delete', { id: p.id });
            state.products = state.products.filter((x) => x !== p);
            toast('Deleted');
            afterProductsChanged();
            return true;
        } catch (e) { toast('Not deleted: ' + e.message, true); return false; }
    }

    // ── orders ─────────────────────────────────────────────────────────
    function renderOrders() {
        const ss = $('#oStatus');
        if (ss.options.length === 1) ss.insertAdjacentHTML('beforeend', STATUSES.map((s) => `<option>${s}</option>`).join(''));
        const q = $('#oSearch').value.trim().toLowerCase();
        const st = ss.value, pay = $('#oPayment').value;
        const list = state.orders.filter((o) =>
            (!st || o.status === st) &&
            (!pay || (pay === 'Online' ? o.paymentMethod === 'Online' : o.paymentMethod !== 'Online')) &&
            (!q || `${o.id} ${o.customerName} ${o.phone} ${o.address} ${o.items}`.toLowerCase().includes(q)));
        $('#orderCount').textContent = `${state.orders.length} total`;
        const pg = paginate(list, 'orders');
        $('#orderList').innerHTML = pg.items.length ? pg.items.map((o) => `
            <div class="card card-o" data-order="${esc(o.id)}">
                <div class="card-main">
                    <div class="card-title"><span class="name">${esc(o.customerName)}</span><span class="badge badge-${STATUS_BADGE[o.status] || 'muted'}">${esc(o.status)}</span></div>
                    <div class="card-meta"><span>${fmtDate(o.date, true)}</span><span>· ${esc(o.id)}</span><span>· ${itemCount(o)} item${itemCount(o) === 1 ? '' : 's'}</span>${o.awb ? `<span>· AWB ${esc(o.awb)}</span>` : ''}${/^failed/i.test(o.shippingStatus) ? '<span class="badge badge-bad">Delhivery failed</span>' : ''}</div>
                </div>
                <div class="o-total"><span class="price">${rupee(o.total)}</span><span class="badge ${o.paymentMethod === 'Online' ? 'badge-ok' : 'badge-muted'}">${o.paymentMethod === 'Online' ? 'Paid online' : 'COD'}</span></div>
                <div class="card-actions">
                    ${statusSelect(o)}
                    <span class="spacer"></span>
                    <a class="btn btn-ghost btn-sm" href="${waLink(o)}" target="_blank" rel="noopener">WhatsApp</a>
                    <button class="btn btn-primary btn-sm" data-act="view">View</button>
                </div>
            </div>`).join('') : `<div class="empty"><div class="big">🛒</div>${state.orders.length ? 'No orders match these filters' : 'No orders yet'}</div>`;
        renderPager($('#orderPager'), 'orders', pg, renderOrders);
    }
    const itemCount = (o) => String(o.items).split('|').filter((s) => s.trim()).length;
    const waPhone = (p) => { const d = String(p).replace(/\D/g, '').slice(-10); return d.length === 10 ? '91' + d : d; };
    const waLink = (o) => `https://wa.me/${waPhone(o.phone)}?text=${encodeURIComponent(`Namaste ${o.customerName}, this is DevPooja about your order ${o.id}.`)}`;
    function statusSelect(o) {
        if (state.backendAdmin === false) return '';
        return `<select class="status-select" data-status-for="${esc(o.id)}" aria-label="Order status">${STATUSES.map((s) => `<option ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
    }
    async function setStatus(o, status, sel) {
        const prev = o.status;
        if (status === prev) return;
        if (status === 'Cancelled' && !confirm(`Mark order ${o.id} as Cancelled?`)) { sel.value = prev; return; }
        sel.disabled = true;
        try {
            await api('updateOrderStatus', { data: { row: o.row, id: o.id, status } });
            o.status = status;
            toast(`${o.id}: ${status}`);
            const pending = state.orders.filter((x) => x.status === 'Pending').length;
            $('#pendingBadge').textContent = pending; $('#pendingBadge').hidden = !pending;
            render(TABS.find((t) => $('#tab-' + t).classList.contains('active')));
            if (!$('#orderSheet').hidden) openOrder(o.id);
        } catch (e) {
            sel.value = prev;
            toast(e.oldBackend ? 'Update the backend (Admin.gs) to change status here' : 'Status not saved: ' + e.message, true);
        } finally { sel.disabled = false; }
    }
    function openOrder(id) {
        const o = state.orders.find((x) => x.id === id);
        if (!o) return;
        $('#orderTitle').textContent = 'Order ' + o.id;
        const items = String(o.items).split('|').map((s) => s.trim()).filter(Boolean);
        $('#orderBody').innerHTML = `
            <div class="step">
                <dl class="kv">
                    <dt>Date</dt><dd>${esc(new Date(o.date).toLocaleString('en-IN'))}</dd>
                    <dt>Status</dt><dd>${statusSelect(o) || `<span class="badge badge-${STATUS_BADGE[o.status] || 'muted'}">${esc(o.status)}</span>`}</dd>
                    <dt>Payment</dt><dd>${o.paymentMethod === 'Online' ? 'Paid online' : 'Cash on delivery'}${o.paymentId ? ` · <code>${esc(o.paymentId)}</code>` : ''}</dd>
                    <dt>Total</dt><dd class="price">${rupee(o.total)}</dd>
                </dl>
            </div>
            ${shipmentBlock(o)}
            <div class="step o-customer">
                <h3>Customer</h3>
                <dl class="kv">
                    <dt>Name</dt><dd>${esc(o.customerName)}</dd>
                    <dt>Phone</dt><dd><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></dd>
                    ${o.email ? `<dt>Email</dt><dd>${esc(o.email)}</dd>` : ''}
                    <dt>Address</dt><dd>${esc(o.address)}</dd>
                </dl>
                <div class="actions-row">
                    <a class="btn btn-primary btn-sm" href="${waLink(o)}" target="_blank" rel="noopener">WhatsApp customer</a>
                    <a class="btn btn-ghost btn-sm" href="tel:${esc(o.phone)}">Call</a>
                </div>
            </div>
            <div class="step">
                <h3>Items (${items.length})</h3>
                <ul class="items">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>
            </div>`;
        $('#orderSheet').hidden = false;
        const copyBtn = $('#copyDlvReport');
        if (copyBtn) copyBtn.onclick = () => copyText(delhiveryReport(o), 'Report copied, no customer details included');
        const hide = $('#hideCustomer');
        if (hide) hide.onchange = () => $('#orderBody').classList.toggle('o-private', hide.checked);
    }

    // Delhivery booking result for one order (columns L-O of the Orders sheet)
    function shipmentBlock(o) {
        const st = String(o.shippingStatus || '');
        const failed = /^failed/i.test(st);
        let badge;
        if (o.awb) badge = `<span class="badge badge-ok">${esc(st || 'Booked')}</span>`;
        else if (failed) badge = '<span class="badge badge-bad">Failed: Delhivery did not accept this shipment</span>';
        else if (st) badge = `<span class="badge badge-muted">${esc(st)}</span>`;
        else badge = `<span class="badge badge-muted">Not sent to Delhivery${o.paymentMethod === 'Online' ? ' (book it from the sheet menu)' : ''}</span>`;
        const note = o.shippingNote
            ? `<div class="dlv-note"><div class="dlv-note-h">Delhivery's reply</div><pre>${esc(o.shippingNote)}</pre></div>`
            : (failed && o.shippingNote === undefined ? '<p class="muted small">Update Admin.gs in Apps Script to see Delhivery\'s reason here.</p>' : '');
        return `
            <div class="step">
                <h3>Delhivery shipment</h3>
                <dl class="kv">
                    <dt>Status</dt><dd>${badge}</dd>
                    ${o.awb ? `<dt>AWB</dt><dd><code>${esc(o.awb)}</code>${o.trackingUrl ? ` · <a href="${esc(o.trackingUrl)}" target="_blank" rel="noopener">Track</a>` : ''}</dd>` : ''}
                </dl>
                ${note}
                ${st || o.awb ? `<div class="actions-row">
                    <button type="button" class="btn btn-ghost btn-sm" id="copyDlvReport">Copy report for Delhivery</button>
                    <label class="check-inline"><input type="checkbox" id="hideCustomer"> Hide customer details (for screenshots)</label>
                </div>` : ''}
            </div>`;
    }
    // Plain-text report with NO customer name, phone, email or address
    function delhiveryReport(o) {
        return [
            'DevPooja · Delhivery shipment report',
            'Order ID: ' + o.id,
            'Order time: ' + new Date(o.date).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST',
            'Payment: ' + (o.paymentMethod === 'Online' ? 'Prepaid' : 'COD') + ' · Amount: ₹' + o.total,
            'Pickup location: Thedevpooja',
            'Booking status: ' + (o.shippingStatus || 'Not sent'),
            o.awb ? 'AWB: ' + o.awb : '',
            o.shippingNote ? 'Delhivery response: ' + o.shippingNote : ''
        ].filter(Boolean).join('\n');
    }
    async function copyText(text, okMsg) {
        try { await navigator.clipboard.writeText(text); }
        catch (e) {
            const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
            document.execCommand('copy'); t.remove();
        }
        toast(okMsg);
    }

    // ── customers (from orders) ────────────────────────────────────────
    function renderCustomers() {
        const map = new Map();
        state.orders.slice().reverse().forEach((o) => {           // oldest → newest, so latest details win
            const key = String(o.phone).replace(/\D/g, '').slice(-10) || o.customerName;
            const c = map.get(key) || { name: '', phone: o.phone, email: '', city: '', orders: 0, spent: 0, last: '' };
            c.name = o.customerName || c.name; c.email = o.email || c.email; c.phone = o.phone || c.phone;
            const m = String(o.address).match(/,\s*([^,]+),\s*[^,]+-\s*\d{6}\s*$/); if (m) c.city = m[1].trim();
            c.orders += 1; if (o.status !== 'Cancelled') c.spent += o.total; c.last = o.date;
            map.set(key, c);
        });
        const q = $('#cSearch').value.trim().toLowerCase();
        const list = Array.from(map.values()).filter((c) => !q || `${c.name} ${c.phone} ${c.city} ${c.email}`.toLowerCase().includes(q))
            .sort((a, b) => new Date(b.last) - new Date(a.last));
        $('#customerCount').textContent = `${map.size} total`;
        const pg = paginate(list, 'customers');
        $('#customerList').innerHTML = pg.items.length ? pg.items.map((c) => `
            <div class="card card-o">
                <div class="card-main">
                    <div class="card-title"><span class="name">${esc(c.name)}</span>${c.orders > 1 ? `<span class="badge badge-gold">Repeat · ${c.orders} orders</span>` : ''}</div>
                    <div class="card-meta"><span>${esc(c.phone)}</span>${c.city ? `<span>· ${esc(c.city)}</span>` : ''}<span>· last ${fmtDate(c.last, true)}</span></div>
                </div>
                <div class="o-total"><span class="price">${rupee(c.spent)}</span><span class="muted small">spent</span></div>
                <div class="card-actions">
                    <span class="spacer"></span>
                    <a class="btn btn-ghost btn-sm" href="tel:${esc(c.phone)}">Call</a>
                    <a class="btn btn-primary btn-sm" href="https://wa.me/${waPhone(c.phone)}" target="_blank" rel="noopener">WhatsApp</a>
                </div>
            </div>`).join('') : `<div class="empty"><div class="big">👥</div>${map.size ? 'No customers match' : 'Customers appear here after their first order'}</div>`;
        renderPager($('#customerPager'), 'customers', pg, renderCustomers);
    }

    // ── settings ───────────────────────────────────────────────────────
    function renderSettings() {
        $('#imgbbApiKey').value = localStorage.getItem('imgbb_api_key') || '';
        $('#uploadMode').textContent = state.imgbbOnServer
            ? '✓ Photos upload through your backend; no key needed on this device.'
            : state.backendAdmin
                ? 'The backend has no ImgBB key yet (Script Property IMGBB_API_KEY). Until then, paste the key below on each device.'
                : 'Photos upload with the key saved on this device.';
        try {
            const s = JSON.parse(localStorage.getItem('social_links') || '{}');
            $('#instagramUrl').value = s.instagram || ''; $('#facebookUrl').value = s.facebook || ''; $('#youtubeUrl').value = s.youtube || '';
        } catch (e) {}
    }

    // ── product editor ─────────────────────────────────────────────────
    const ed = { id: null, photos: [], tags: [], dirty: false };
    let photoSeq = 0;

    function buildCategoryChips() {
        const box = $('#fCategory');
        if (box.children.length) return;
        box.innerHTML = Object.keys(CATS).map((c) => `<button type="button" class="chip" role="radio" aria-checked="false" data-cat="${c}">${esc(CATS[c])}</button>`).join('');
    }
    function setCategory(c) { $$('#fCategory .chip').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.cat === c))); $('#fCategory').classList.remove('is-invalid'); }
    const getCategory = () => { const b = $('#fCategory .chip[aria-checked="true"]'); return b ? b.dataset.cat : ''; };

    function buildVariantOptions(current) {
        const groups = {};
        state.products.forEach((p) => { if (p.variant_group) (groups[p.variant_group] = groups[p.variant_group] || []).push(p); });
        const singles = state.products.filter((p) => !p.variant_group && String(p.id) !== String(ed.id)).sort((a, b) => a.name.localeCompare(b.name));
        $('#fVariantOf').innerHTML =
            `<option value="">— choose the product —</option>` +
            (Object.keys(groups).length ? `<optgroup label="Already has sizes">${Object.keys(groups).map((g) => `<option value="g:${esc(g)}">${esc(groups[g][0].name)} (${groups[g].map((p) => esc(p.variant_label || '?')).join(', ')})</option>`).join('')}</optgroup>` : '') +
            `<optgroup label="Single products">${singles.map((p) => `<option value="p:${esc(p.id)}">${esc(p.name)} · ${rupee(p.price)}</option>`).join('')}</optgroup>` +
            `<option value="new">This is the first size (others come later)</option>`;
        $('#fVariantOf').value = current || '';
        variantHint();
    }
    function variantHint() {
        const v = $('#fVariantOf').value;
        let h = '';
        if (v.startsWith('p:')) {
            const other = findProduct(v.slice(2));
            h = other ? `"${other.name}" will be linked as another size. You'll be asked what its size is called.` : '';
        } else if (v.startsWith('g:')) h = 'Customers will see this as one more size choice on that product.';
        else if (v === 'new') h = 'Add the other sizes later with "＋ Size" in the product list.';
        $('#variantHint').textContent = h;
    }

    function renderTags() {
        const box = $('#fTags'), input = $('#fTagInput');
        $$('.tag', box).forEach((t) => t.remove());
        ed.tags.forEach((t, i) => input.insertAdjacentHTML('beforebegin', `<span class="tag">${esc(t)}<button type="button" data-tag="${i}" aria-label="Remove ${esc(t)}">✕</button></span>`));
    }
    function addTagFromInput() {
        const input = $('#fTagInput');
        input.value.split(/[|,]/).map((s) => s.trim()).filter(Boolean).forEach((t) => { if (!ed.tags.includes(t) && ed.tags.length < 8) ed.tags.push(t); });
        input.value = '';
        renderTags(); markDirty();
    }

    function renderPhotos() {
        const box = $('#photos');
        $$('.photo', box).forEach((n) => n.remove());
        const add = $('#photoAdd');
        ed.photos.forEach((ph, i) => {
            add.insertAdjacentHTML('beforebegin', `
                <div class="photo ${i === 0 ? 'is-main' : ''}" data-ph="${ph.key}">
                    <img src="${esc(ph.preview || ph.url)}" alt="">
                    ${i === 0 ? '<span class="photo-main-tag">MAIN</span>' : ''}
                    ${ph.status === 'uploading' ? '<div class="photo-state"><div class="photo-bar"><i></i></div><span style="margin-top:28px">Uploading…</span></div>' : ''}
                    ${ph.status === 'error' ? `<div class="photo-state is-error">${esc(ph.error || 'Upload failed')}<br>tap ↻</div>` : ''}
                    <div class="photo-tools">
                        <button type="button" class="p-star" data-ph-act="main" title="Make main photo" aria-label="Make main photo">★</button>
                        ${ph.status === 'error' ? '<button type="button" data-ph-act="retry" aria-label="Retry upload">↻</button>' : ''}
                        <button type="button" data-ph-act="remove" title="Remove" aria-label="Remove photo">✕</button>
                    </div>
                </div>`);
        });
        add.hidden = ed.photos.length >= MAX_PHOTOS;
        $('#photosError').hidden = true;
    }

    function compress(file) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.onload = () => {
                const max = 1600, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
                const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
                const c = document.createElement('canvas'); c.width = w; c.height = h;
                const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(url);
                resolve(c.toDataURL('image/jpeg', 0.85));
            };
            img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Not a photo')); };
            img.src = url;
        });
    }
    async function uploadDataUrl(dataUrl, name) {
        if (state.backendAdmin !== false && !uploadDataUrl.local) {
            try {
                const r = await api('uploadImage', { data: { base64: dataUrl, name } });
                state.imgbbOnServer = true;
                return r.url;
            } catch (e) {
                if (!e.oldBackend && !/^IMGBB_NOT_CONFIGURED/.test(e.message)) throw e;
                uploadDataUrl.local = true;     // fall back to the device key for this session
            }
        }
        const key = localStorage.getItem('imgbb_api_key');
        if (!key) throw new Error('Add the ImgBB key in Settings');
        const fd = new FormData();
        fd.append('key', key); fd.append('image', dataUrl.replace(/^data:[^,]+,/, '')); fd.append('name', name);
        const r = await fetch('https://api.imgbb.com/1/upload', { method: 'POST', body: fd });
        const j = await r.json();
        if (!j.success) throw new Error((j.error && j.error.message) || 'Upload failed');
        return j.data.url;
    }
    function startUpload(ph) {
        ph.status = 'uploading'; ph.error = '';
        ph.promise = uploadDataUrl(ph.preview, slug($('#fName').value || 'product'))
            .then((url) => { ph.url = url; ph.status = 'ready'; })
            .catch((e) => { ph.status = 'error'; ph.error = e.message; })
            .finally(() => { if (!$('#editor').hidden) renderPhotos(); saveDraft(); });
        renderPhotos();
    }
    async function addFiles(files) {
        const room = MAX_PHOTOS - ed.photos.length;
        const list = Array.from(files).filter((f) => /^image\//.test(f.type)).slice(0, Math.max(0, room));
        if (files.length > room) toast(`Only ${MAX_PHOTOS} photos per product`, true);
        for (const f of list) {
            if (f.size > 25 * 1024 * 1024) { toast(`${f.name} is too large (max 25 MB)`, true); continue; }
            try {
                const ph = { key: ++photoSeq, preview: await compress(f), url: '', status: 'uploading' };
                ed.photos.push(ph);
                startUpload(ph);
                markDirty();
            } catch (e) { toast(`${f.name}: ${e.message}`, true); }
        }
    }

    function markDirty() { ed.dirty = true; saveDraft(); }
    const saveDraft = debounce(() => {
        if (ed.id || $('#editor').hidden) return;          // drafts only for new products
        const d = readForm();
        d.photos = ed.photos.filter((p) => p.url).map((p) => p.url);
        localStorage.setItem('admin_draft', JSON.stringify(d));
        const n = $('#draftNote'); n.hidden = false;
    }, 600);

    function readForm() {
        return {
            name: $('#fName').value.trim(),
            category: getCategory(),
            price: $('#fPrice').value,
            mrp: $('#fMrp').value,
            quantity: $('#fQty').value,
            featured: $('#fFeatured').checked,
            description: $('#fDesc').value.trim(),
            tags: ed.tags.slice(),
            hasVariant: $('#fHasVariant').checked,
            variantOf: $('#fVariantOf').value,
            variantLabel: $('#fVariantLabel').value.trim()
        };
    }
    function fillForm(d) {
        $('#fName').value = d.name || '';
        setCategory(d.category || '');
        $('#fPrice').value = d.price != null ? d.price : '';
        $('#fMrp').value = d.mrp ? d.mrp : '';
        $('#fQty').value = d.quantity != null && d.quantity !== '' ? d.quantity : 10;
        $('#fFeatured').checked = !!d.featured;
        $('#fDesc').value = d.description || '';
        ed.tags = (d.tags || []).slice(); renderTags();
        $('#fHasVariant').checked = !!d.hasVariant;
        $('#variantBox').hidden = !d.hasVariant;
        buildVariantOptions(d.variantOf || '');
        $('#fVariantLabel').value = d.variantLabel || '';
        $$('.input.is-invalid').forEach((i) => i.classList.remove('is-invalid'));
    }

    function openEditor(mode, product) {
        buildCategoryChips();
        ed.id = mode === 'edit' ? product.id : null;
        ed.dirty = false;
        ed.photos = [];
        $('#draftNote').hidden = true;
        $('#editorTitle').textContent = mode === 'edit' ? 'Edit product' : mode === 'size' ? 'Add another size' : 'Add product';
        $('#deleteFromEditor').hidden = mode !== 'edit';
        $('#saveAddAnother').hidden = mode === 'edit';
        $('#editor').hidden = false;

        if (product) {
            const urls = [product.image, product.image2, product.image3, product.image4, product.image5].filter(Boolean);
            ed.photos = urls.map((u) => ({ key: ++photoSeq, url: u, preview: '', status: 'ready' }));
            const group = product.variant_group;
            fillForm({
                name: product.name, category: product.category,
                price: product.price, mrp: product.mrp, quantity: mode === 'size' ? 10 : product.quantity, featured: mode === 'size' ? false : product.featured,
                description: product.description, tags: product.features,
                hasVariant: mode === 'size' || !!group,
                variantOf: mode === 'size' ? (group ? 'g:' + group : 'p:' + product.id) : (group ? 'g:' + group : ''),
                variantLabel: mode === 'size' ? '' : product.variant_label
            });
            if (mode === 'edit' && group) buildVariantOptions('g:' + group);
        } else {
            const draft = JSON.parse(localStorage.getItem('admin_draft') || 'null');
            fillForm(draft || {});
            if (draft) {
                ed.photos = (draft.photos || []).map((u) => ({ key: ++photoSeq, url: u, preview: '', status: 'ready' }));
                toast('Restored your unsaved draft');
                $('#draftNote').hidden = false;
            }
        }
        renderPhotos();
        setTimeout(() => (mode === 'size' ? $('#fVariantLabel') : $('#fName')).focus(), 50);
    }
    function closeEditor(force) {
        if (!force && ed.id && ed.dirty && !confirm('Discard your changes to this product?')) return;
        $('#editor').hidden = true;
    }

    function validate(d) {
        let first = null;
        const bad = (el, cond) => { el.classList.toggle('is-invalid', cond); if (cond && !first) first = el; };
        bad($('#fName'), !d.name);
        $('#fCategory').classList.toggle('is-invalid', !d.category); if (!d.category && !first) first = $('#fCategory');
        bad($('#fPrice'), d.price === '' || Number(d.price) < 0);
        bad($('#fMrp'), d.mrp !== '' && Number(d.mrp) > 0 && Number(d.mrp) < Number(d.price));
        bad($('#fQty'), d.quantity === '' || Number(d.quantity) < 0 || !Number.isInteger(Number(d.quantity)));
        if (d.hasVariant) {
            bad($('#fVariantOf'), !d.variantOf);
            bad($('#fVariantLabel'), !d.variantLabel);
        }
        const noPhoto = !ed.photos.length;
        $('#photosError').hidden = !noPhoto; if (noPhoto && !first) first = $('#photos');
        if (first) { first.scrollIntoView({ block: 'center', behavior: 'smooth' }); toast('Please fill the highlighted fields', true); }
        return !first;
    }

    async function saveProduct(addAnother) {
        const d = readForm();
        if (!validate(d)) return;
        const btn = addAnother ? $('#saveAddAnother') : $('#saveProduct');
        busy(btn, true);
        try {
            // wait for any photo still uploading
            const waiting = ed.photos.filter((p) => p.status === 'uploading');
            if (waiting.length) { toast('Finishing photo upload…'); await Promise.all(waiting.map((p) => p.promise)); }
            const failed = ed.photos.filter((p) => p.status !== 'ready');
            if (failed.length) throw new Error('Some photos did not upload. Tap ↻ on them or remove them.');
            const urls = ed.photos.map((p) => p.url);

            // variants
            let group = '', label = '', linkOther = null;
            if (d.hasVariant) {
                label = d.variantLabel;
                if (d.variantOf.startsWith('g:')) group = d.variantOf.slice(2);
                else if (d.variantOf.startsWith('p:')) {
                    const other = findProduct(d.variantOf.slice(2));
                    group = slug(other ? other.name : d.name) + '-' + Date.now().toString(36).slice(-4);
                    if (other) {
                        const otherLabel = prompt(`What is the size of "${other.name}" called? (e.g. 250g, Small)`, other.variant_label || '');
                        if (otherLabel === null) throw new Error('Cancelled');
                        linkOther = Object.assign({}, other, { variant_group: group, variant_label: otherLabel.trim() || 'Regular' });
                    }
                } else group = slug(d.name) + '-' + Date.now().toString(36).slice(-4);
            }

            const product = {
                name: d.name, category: d.category, price: Number(d.price), mrp: Number(d.mrp) || 0, quantity: parseInt(d.quantity, 10),
                description: d.description, features: d.tags, featured: d.featured,
                image: urls[0] || '', image2: urls[1] || '', image3: urls[2] || '', image4: urls[3] || '', image5: urls[4] || '',
                variant_group: group, variant_label: label
            };

            if (ed.id) {
                await api('update', { id: ed.id, data: productPayload(product) });
                Object.assign(findProduct(ed.id), product);
            } else {
                const r = await api('add', { data: productPayload(product) });
                state.products.unshift(normProduct(Object.assign({ id: (r && r.id) || Date.now() }, product)));
                localStorage.removeItem('admin_draft');
            }
            if (linkOther) {
                await api('update', { id: linkOther.id, data: productPayload(linkOther) });
                Object.assign(findProduct(linkOther.id), linkOther);
            }
            toast(ed.id ? 'Saved ✓' : `"${product.name}" added ✓`);
            afterProductsChanged();
            if (addAnother) {
                const keepCat = d.category;
                openEditor('new');
                localStorage.removeItem('admin_draft');
                fillForm({ category: keepCat });
                ed.photos = []; renderPhotos();
            } else closeEditor(true);
        } catch (e) {
            if (e.message !== 'Cancelled') toast('Not saved: ' + e.message, true);
        } finally { busy(btn, false); }
    }

    // ── wiring ─────────────────────────────────────────────────────────
    function wire() {
        // navigation
        $('.nav').addEventListener('click', (e) => { const b = e.target.closest('.nav-btn'); if (b) show(b.dataset.tab); });
        document.addEventListener('click', (e) => {
            const go = e.target.closest('[data-goto]');
            if (go) {
                if (go.dataset.stock !== undefined) { $('#pStock').value = go.dataset.stock || ''; state.page.products = 1; }
                if (go.dataset.status !== undefined) { $('#oStatus').value = go.dataset.status || ''; state.page.orders = 1; }
                show(go.dataset.goto);
                return;
            }
            if (e.target.closest('[data-action="new-product"]')) { openEditor('new'); return; }
            const q = e.target.closest('.qty button[data-q]');
            if (q) { bumpQty(q.closest('.qty').dataset.qty, Number(q.dataset.q)); return; }
            const row = e.target.closest('[data-order]');
            if (row && !e.target.closest('select, a, button:not([data-act="view"])')) { openOrder(row.dataset.order); return; }
            const act = e.target.closest('#productList [data-act]');
            if (act) {
                const p = findProduct(act.closest('.card').dataset.id);
                if (act.dataset.act === 'edit') openEditor('edit', p);
                else if (act.dataset.act === 'size') openEditor('size', p);
                else if (act.dataset.act === 'delete') deleteProduct(p.id);
            }
        });
        document.addEventListener('change', (e) => {
            const s = e.target.closest('select[data-status-for]');
            if (s) { const o = state.orders.find((x) => x.id === s.dataset.statusFor); if (o) setStatus(o, s.value, s); }
        });

        // filters
        const reProducts = () => { state.page.products = 1; renderProducts(); };
        $('#pSearch').addEventListener('input', debounce(reProducts, 200));
        ['#pCategory', '#pStock', '#pSort'].forEach((s) => $(s).addEventListener('change', reProducts));
        const reOrders = () => { state.page.orders = 1; renderOrders(); };
        $('#oSearch').addEventListener('input', debounce(reOrders, 200));
        ['#oStatus', '#oPayment'].forEach((s) => $(s).addEventListener('change', reOrders));
        $('#cSearch').addEventListener('input', debounce(() => { state.page.customers = 1; renderCustomers(); }, 200));
        $('#reloadOrders').addEventListener('click', async (e) => {
            busy(e.currentTarget, true);
            try { await loadOrders(true); renderOrders(); toast('Orders refreshed'); } catch (err) { toast(err.message, true); }
            busy(e.currentTarget, false);
        });

        // editor
        const form = $('#productForm');
        form.addEventListener('submit', (e) => { e.preventDefault(); saveProduct(false); });
        form.addEventListener('input', (e) => { if (e.target.classList) e.target.classList.remove('is-invalid'); markDirty(); });
        form.addEventListener('change', (e) => { if (e.target.classList) e.target.classList.remove('is-invalid'); });
        $('#saveAddAnother').addEventListener('click', () => saveProduct(true));
        $('#deleteFromEditor').addEventListener('click', async () => { if (await deleteProduct(ed.id)) closeEditor(true); });
        $('#fCategory').addEventListener('click', (e) => { const c = e.target.closest('.chip'); if (c) { setCategory(c.dataset.cat); markDirty(); } });
        $('.stepper').addEventListener('click', (e) => {
            const b = e.target.closest('[data-step]'); if (!b) return;
            const i = $('#fQty'); i.value = Math.max(0, (parseInt(i.value, 10) || 0) + Number(b.dataset.step)); markDirty();
        });
        $('#fHasVariant').addEventListener('change', (e) => { $('#variantBox').hidden = !e.target.checked; if (e.target.checked && !$('#fVariantOf').value) buildVariantOptions(''); });
        $('#fVariantOf').addEventListener('change', variantHint);
        $('#fTagInput').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTagFromInput(); }
            else if (e.key === 'Backspace' && !e.target.value && ed.tags.length) { ed.tags.pop(); renderTags(); markDirty(); }
        });
        $('#fTagInput').addEventListener('blur', () => { if ($('#fTagInput').value.trim()) addTagFromInput(); });
        $('#fTags').addEventListener('click', (e) => {
            const x = e.target.closest('[data-tag]');
            if (x) { ed.tags.splice(Number(x.dataset.tag), 1); renderTags(); markDirty(); } else $('#fTagInput').focus();
        });

        // photos: pick, drop, paste
        $('#photoInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
        const zone = $('#photos');
        zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('is-drop'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('is-drop'));
        zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('is-drop'); addFiles(e.dataTransfer.files); });
        document.addEventListener('paste', (e) => {
            if ($('#editor').hidden) return;
            const files = Array.from(e.clipboardData.files || []);
            if (files.length) { e.preventDefault(); addFiles(files); }
        });
        zone.addEventListener('click', (e) => {
            const b = e.target.closest('[data-ph-act]'); if (!b) return;
            const key = Number(b.closest('.photo').dataset.ph);
            const i = ed.photos.findIndex((p) => p.key === key);
            if (i < 0) return;
            if (b.dataset.phAct === 'remove') ed.photos.splice(i, 1);
            else if (b.dataset.phAct === 'main') ed.photos.unshift(ed.photos.splice(i, 1)[0]);
            else if (b.dataset.phAct === 'retry') startUpload(ed.photos[i]);
            renderPhotos(); markDirty();
        });

        // sheets: close buttons, backdrop, Escape
        $$('.sheet').forEach((sh) => {
            sh.addEventListener('click', (e) => {
                if (e.target.closest('[data-close]') || e.target === sh) {
                    if (sh.id === 'editor') closeEditor(); else if (sh.id !== 'reauth') sh.hidden = true;
                }
            });
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            if (!$('#orderSheet').hidden) $('#orderSheet').hidden = true;
            else if (!$('#editor').hidden) closeEditor();
        });

        // settings
        $('#saveImgbb').addEventListener('click', () => {
            const k = $('#imgbbApiKey').value.trim();
            if (k) localStorage.setItem('imgbb_api_key', k); else localStorage.removeItem('imgbb_api_key');
            toast(k ? 'Key saved on this device' : 'Key removed from this device');
        });
        $('#saveSocial').addEventListener('click', () => {
            const s = { instagram: $('#instagramUrl').value.trim(), facebook: $('#facebookUrl').value.trim(), youtube: $('#youtubeUrl').value.trim() };
            localStorage.setItem('social_links', JSON.stringify(s));
            window.dispatchEvent(new CustomEvent('socialLinksUpdated', { detail: s }));
            toast('Links saved');
        });

        $('#logoutBtn').addEventListener('click', logout);
        window.addEventListener('beforeunload', (e) => {
            if (!$('#editor').hidden && ed.id && ed.dirty) { e.preventDefault(); e.returnValue = ''; }
        });
    }

    // ── start ──────────────────────────────────────────────────────────
    let entered = false;
    async function enterApp() {
        if (entered) return;
        entered = true;
        $('#loginScreen').hidden = true;
        $('#app').hidden = false;
        const who = me();
        $('#userChip').textContent = who.email || '';
        const tab = (location.hash || '#dashboard').slice(1);
        $$('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + tab));
        $('#productList').innerHTML = loadingHtml('Loading products…');
        $('#stats').innerHTML = loadingHtml('Loading…');
        try {
            await loadProducts();
        } catch (e) {
            toast('Could not load products: ' + e.message, true);
        }
        if (state.backendAdmin) api('whoami').then((r) => { state.imgbbOnServer = !!(r && r.imgbb); }).catch(() => {});
        show(tab);
    }

    document.addEventListener('DOMContentLoaded', () => {
        wire();
        const t = sessionStorage.getItem(TOKEN_KEY);
        const p = jwt(t || '');
        if (tokenOk(t) && p && allowedEmails().includes(String(p.email).toLowerCase())) enterApp();
        else {
            sessionStorage.removeItem(TOKEN_KEY);
            renderGButton($('#googleSignInBtn'));
        }
    });
})();
