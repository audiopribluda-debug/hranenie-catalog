// =============================================================================
// Client catalog logic (app.js)
// =============================================================================
// Autonomously loads encrypted local bundle and syncs updates from CSV sheets.
// Pure DOM assembly via createElement and createElementNS.
// =============================================================================

(function (root, factory) {
    'use strict';
    const core = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = core;
    }
    root.HranenieCatalogCore = core;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const KNOWN_CATEGORY_META = Object.freeze({
        'лион и фурнитура': { id: 'lion_fasteners', shortTitle: 'Лион и фурн.' },
        'стены и штанги': { id: 'walls_mount', shortTitle: 'Стены/штанги' },
        'свет и электрика': { id: 'lighting_electric', shortTitle: 'Свет/электр.' },
        'закладные и купе': { id: 'timber_coupe', shortTitle: 'Закл./купе' },
        'наполнение 3p': { id: 'lion_3p_fill', shortTitle: 'Наполн. 3P' },
        'короба и плечики': { id: 'boxes_org', shortTitle: 'Короба/плеч.' },
        'ручки, крючки, зеркала': { id: 'handles_hooks', shortTitle: 'Ручки/зерк.' },
        'мебель и тумбы': { id: 'furniture_storage', shortTitle: 'Мебель/тумбы' }
    });

    const CATEGORY_ALIAS_BY_ID = Object.freeze({
        lion_fasteners: 'Лион и фурнитура',
        walls_mount: 'Стены и штанги',
        lighting_electric: 'Свет и электрика',
        timber_coupe: 'Закладные и купе',
        lion_3p_fill: 'Наполнение 3P',
        boxes_org: 'Короба и плечики',
        handles_hooks: 'Ручки, крючки, зеркала',
        furniture_storage: 'Мебель и тумбы'
    });

    const HIDE_VALUES = new Set(['да', '1', 'true', 'скрыть', 'hidden', 'архив', 'выведен', 'x', '+']);
    const INACTIVE_STATUS_VALUES = new Set(['нет', '0', 'false', 'скрыть', 'скрыто', 'архив', 'выведен', 'hidden']);
    const FAVORITES_CAT_ID = '__favorites__';

    function cleanText(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/\u2014/g, ' - ')
            .replace(/[\r\n]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function slugifyCategory(title) {
        const clean = cleanText(title).toLowerCase();
        if (KNOWN_CATEGORY_META[clean]) {
            return KNOWN_CATEGORY_META[clean].id;
        }
        let hash = 0;
        for (let i = 0; i < clean.length; i += 1) {
            hash = ((hash << 5) - hash + clean.charCodeAt(i)) | 0;
        }
        const safeAscii = clean
            .replace(/[^a-z0-9а-яё]+/gi, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 18);
        return 'cat_' + Math.abs(hash).toString(36) + (safeAscii ? '_' + safeAscii : '');
    }

    function makeShortCategoryTitle(title) {
        const clean = cleanText(title);
        const key = clean.toLowerCase();
        if (KNOWN_CATEGORY_META[key]) {
            return KNOWN_CATEGORY_META[key].shortTitle;
        }
        if (clean.length <= 18) return clean;
        return clean.slice(0, 17).trim() + '.';
    }

    function sanitizeExternalUrl(rawUrl, fallback) {
        const str = cleanText(rawUrl);
        if (!str) return fallback || '';
        try {
            const parsed = new URL(str);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.toString();
            }
        } catch (err) {
            return fallback || '';
        }
        return fallback || '';
    }

    function sanitizeImageUrl(rawUrl) {
        const str = cleanText(rawUrl);
        if (!str) return '';
        if (/^img\/[a-zA-Z0-9._-]+\.(webp|png|jpe?g|gif|svg)$/i.test(str)) {
            return str;
        }
        try {
            const parsed = new URL(str);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
                return parsed.toString();
            }
        } catch (err) {
            return '';
        }
        return '';
    }

    function normalizeSheetCsvUrl(rawUrl, options) {
        const opts = options || {};
        const allowAnyHttps = Boolean(opts.allowAnyHttps);
        const str = cleanText(rawUrl);
        if (!str) return '';

        let parsed;
        try {
            parsed = new URL(str);
        } catch (err) {
            return '';
        }

        if (parsed.protocol !== 'https:') {
            return '';
        }

        const isGoogleSheets = parsed.hostname === 'docs.google.com' &&
            parsed.pathname.indexOf('/spreadsheets/') === 0;

        if (!isGoogleSheets) {
            return allowAnyHttps ? parsed.toString() : '';
        }

        let gid = parsed.searchParams.get('gid') || '';
        if (!gid && parsed.hash) {
            const gidMatch = parsed.hash.match(/gid=(\d+)/);
            if (gidMatch) gid = gidMatch[1];
        }

        // Вариант опубликованной ссылки /spreadsheets/d/e/2PACX-.../pubhtml или /pub
        const pubMatch = parsed.pathname.match(/^(\/spreadsheets\/d\/e\/[^/]+)\/(pubhtml|pub)\b/);
        if (pubMatch) {
            const outUrl = new URL('https://docs.google.com' + pubMatch[1] + '/pub');
            outUrl.searchParams.set('output', 'csv');
            if (gid) {
                outUrl.searchParams.set('gid', gid);
                outUrl.searchParams.set('single', 'true');
            }
            return outUrl.toString();
        }

        // Уже готовая export/gviz ссылка на CSV
        if (parsed.pathname.indexOf('/gviz/tq') !== -1 || parsed.pathname.indexOf('/export') !== -1) {
            return parsed.toString();
        }

        // Обычная ссылка вида /spreadsheets/d/<ID>/edit#gid=123
        const sheetMatch = parsed.pathname.match(/^\/spreadsheets\/d\/([^/]+)/);
        if (sheetMatch && sheetMatch[1] !== 'e') {
            return 'https://docs.google.com/spreadsheets/d/' + sheetMatch[1] +
                '/gviz/tq?tqx=out:csv' + (gid ? '&gid=' + encodeURIComponent(gid) : '');
        }

        return parsed.toString();
    }

    function detectCsvDelimiter(text) {
        const clean = String(text || '').replace(/^\uFEFF/, '');
        let inQuotes = false;
        let commas = 0;
        let semis = 0;
        const limit = Math.min(clean.length, 4096);

        for (let i = 0; i < limit; i += 1) {
            const ch = clean[i];
            if (ch === '"') {
                if (inQuotes && clean[i + 1] === '"') {
                    i += 1;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (!inQuotes) {
                if (ch === '\n' || ch === '\r') break;
                if (ch === ',') commas += 1;
                else if (ch === ';') semis += 1;
            }
        }
        return semis > commas ? ';' : ',';
    }

    function parseCsv(text) {
        const input = String(text || '').replace(/^\uFEFF/, '');
        if (!input.trim()) return [];
        const delimiter = detectCsvDelimiter(input);
        const rows = [];
        let row = [];
        let field = '';
        let inQuotes = false;

        for (let i = 0; i < input.length; i += 1) {
            const ch = input[i];
            if (inQuotes) {
                if (ch === '"') {
                    if (input[i + 1] === '"') {
                        field += '"';
                        i += 1;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field += ch;
                }
            } else if (ch === '"') {
                inQuotes = true;
            } else if (ch === delimiter) {
                row.push(field);
                field = '';
            } else if (ch === '\r') {
                if (input[i + 1] === '\n') i += 1;
                row.push(field);
                if (row.some((c) => c.trim() !== '')) rows.push(row);
                row = [];
                field = '';
            } else if (ch === '\n') {
                row.push(field);
                if (row.some((c) => c.trim() !== '')) rows.push(row);
                row = [];
                field = '';
            } else {
                field += ch;
            }
        }

        if (field !== '' || row.length > 0) {
            row.push(field);
            if (row.some((c) => c.trim() !== '')) rows.push(row);
        }
        return rows;
    }

    function roundQty(value, isWeight) {
        const num = Number(value);
        if (!Number.isFinite(num) || num <= 0) return 0;
        if (isWeight) {
            return Math.round(num * 100) / 100;
        }
        return Math.round(num);
    }

    function detectColumnMap(headerRow) {
        const map = {
            cat: -1,
            sub: -1,
            sku: -1,
            name: -1,
            note: -1,
            unit: -1,
            step: -1,
            image: -1,
            tags: -1,
            service: -1,
            hide: -1,
            hideMode: 'hide'
        };

        headerRow.forEach((raw, idx) => {
            const h = cleanText(raw).toLowerCase();
            if (!h) return;
            if (map.cat === -1 && /^(категори|раздел|category)/.test(h)) {
                map.cat = idx;
            } else if (map.sub === -1 && /^(подгрупп|групп|subgroup)/.test(h)) {
                map.sub = idx;
            } else if (map.sku === -1 && /^(артикул|лм|sku|код)/.test(h)) {
                map.sku = idx;
            } else if (map.name === -1 && /^(назван|наименован|товар|name|title)/.test(h)) {
                map.name = idx;
            } else if (map.note === -1 && /^(подсказк|коммент|описан|примечан|note)/.test(h)) {
                map.note = idx;
            } else if (map.unit === -1 && /^(ед|единиц|unit)/.test(h)) {
                map.unit = idx;
            } else if (map.step === -1 && /^(шаг|step)/.test(h)) {
                map.step = idx;
            } else if (map.image === -1 && /^(фото|картинк|изображ|image|img)/.test(h)) {
                map.image = idx;
            } else if (map.tags === -1 && /^(теги|ключев|поиск|tags)/.test(h)) {
                map.tags = idx;
            } else if (map.service === -1 && /^(услуг|монтаж|service)/.test(h)) {
                map.service = idx;
            } else if (map.hide === -1 && /^(скрыт|hidden)/.test(h)) {
                map.hide = idx;
                map.hideMode = 'hide';
            } else if (map.hide === -1 && /^(статус|активн|status|active)/.test(h)) {
                map.hide = idx;
                map.hideMode = 'status';
            }
        });

        return map;
    }

    function shouldSkipRow(rawHideVal, hideMode) {
        const val = cleanText(rawHideVal).toLowerCase();
        if (!val) return false;
        if (hideMode === 'status') {
            return INACTIVE_STATUS_VALUES.has(val);
        }
        return HIDE_VALUES.has(val) || val === 'нет';
    }

    function parseStepValue(rawStep, unit) {
        const unitClean = cleanText(unit).toLowerCase();
        const isUnitWeight = /^(кг|г|гр|л|м|п\.?м\.?|м2|м²)\b/.test(unitClean);
        const normalized = cleanText(rawStep).replace(',', '.');
        const parsed = parseFloat(normalized);
        if (Number.isFinite(parsed) && parsed > 0) {
            const isWeight = isUnitWeight || parsed < 1;
            return { step: parsed, isWeight };
        }
        return { step: isUnitWeight ? 0.1 : 1, isWeight: isUnitWeight };
    }

    function buildCatalogModel(rawItems, imgManifest, explicitCategories) {
        const manifest = (imgManifest && typeof imgManifest === 'object') ? imgManifest : {};
        const catMap = Object.create(null);
        const categories = [];
        const items = [];
        const itemsBySku = Object.create(null);
        const seenCardKeys = Object.create(null);

        if (Array.isArray(explicitCategories)) {
            explicitCategories.forEach((cat) => {
                if (!cat || !cat.id) return;
                const title = cleanText(cat.title || CATEGORY_ALIAS_BY_ID[cat.id] || cat.id);
                const entry = {
                    id: String(cat.id),
                    title,
                    shortTitle: cleanText(cat.shortTitle || makeShortCategoryTitle(title))
                };
                if (!catMap[entry.id]) {
                    catMap[entry.id] = entry;
                    categories.push(entry);
                }
            });
        }

        (Array.isArray(rawItems) ? rawItems : []).forEach((it) => {
            if (!it) return;
            const skuMatch = String(it.sku || '').match(/\b(\d{8})\b/);
            if (!skuMatch) return;
            const sku = skuMatch[1];

            const name = cleanText(it.name);
            if (!name) return;

            const catTitle = cleanText(it.catTitle || CATEGORY_ALIAS_BY_ID[it.cat] || 'Разное');
            const catId = cleanText(it.cat) || slugifyCategory(catTitle);
            if (!catMap[catId]) {
                const entry = {
                    id: catId,
                    title: catTitle,
                    shortTitle: makeShortCategoryTitle(catTitle)
                };
                catMap[catId] = entry;
                categories.push(entry);
            }

            const sub = cleanText(it.sub) || 'Общее';
            const cardKey = catId + '::' + sub + '::' + sku;
            if (seenCardKeys[cardKey]) return;
            seenCardKeys[cardKey] = true;

            const unit = cleanText(it.unit) || 'шт.';
            const stepInfo = parseStepValue(it.step, unit);
            const isWeight = Boolean(it.isWeight) || stepInfo.isWeight;
            const step = Number.isFinite(Number(it.step)) && Number(it.step) > 0 ? Number(it.step) : stepInfo.step;
            const defaultQty = Number.isFinite(Number(it.defaultQty)) && Number(it.defaultQty) > 0
                ? Number(it.defaultQty)
                : (isWeight ? 1 : 1);

            const note = cleanText(it.note);
            const tags = cleanText(it.tags);
            const rawSrvList = Array.isArray(it.services)
                ? it.services
                : (typeof it.services === 'string' && it.services.trim() ? it.services.split(/\s*\|\s*/) : []);
            const services = rawSrvList.map((s) => cleanText(s)).filter(Boolean);
            const explicitImg = sanitizeImageUrl(it.imageUrl);
            const fallbackImg = sanitizeImageUrl(manifest[sku] || '');
            const imageUrl = explicitImg || fallbackImg;

            const normalizedItem = {
                sku,
                cat: catId,
                catTitle: catMap[catId].title,
                sub,
                name,
                note,
                unit,
                step,
                defaultQty,
                isWeight,
                tags,
                services,
                imageUrl,
                searchHaystack: [sku, name, note, catMap[catId].title, sub, tags, services.join(' ')].join(' ').toLowerCase()
            };

            items.push(normalizedItem);
            if (!itemsBySku[sku]) itemsBySku[sku] = normalizedItem;
        });

        return {
            categories,
            items,
            itemsBySku
        };
    }

    function rowsToCatalog(rows, imgManifest) {
        if (!Array.isArray(rows) || rows.length < 2) {
            return buildCatalogModel([], imgManifest, []);
        }

        const header = rows[0];
        const col = detectColumnMap(header);
        if (col.sku === -1 || col.name === -1) {
            return buildCatalogModel([], imgManifest, []);
        }

        const parsedItems = [];
        for (let r = 1; r < rows.length; r += 1) {
            const cells = rows[r];
            if (!Array.isArray(cells)) continue;

            if (col.hide !== -1 && shouldSkipRow(cells[col.hide], col.hideMode)) {
                continue;
            }

            const rawSku = cells[col.sku] || '';
            const skuMatch = String(rawSku).match(/\b(\d{8})\b/);
            if (!skuMatch) continue;

            const name = cleanText(cells[col.name]);
            if (!name) continue;

            const catTitle = col.cat !== -1 ? (cleanText(cells[col.cat]) || 'Разное') : 'Разное';
            const sub = col.sub !== -1 ? (cleanText(cells[col.sub]) || 'Общее') : 'Общее';
            const note = col.note !== -1 ? cleanText(cells[col.note]) : '';
            const unit = col.unit !== -1 ? (cleanText(cells[col.unit]) || 'шт.') : 'шт.';
            const stepInfo = parseStepValue(col.step !== -1 ? cells[col.step] : '', unit);
            const rawImg = col.image !== -1 ? cleanText(cells[col.image]) : '';
            const tags = col.tags !== -1 ? cleanText(cells[col.tags]) : '';
            const services = col.service !== -1 ? cleanText(cells[col.service]) : '';

            parsedItems.push({
                sku: skuMatch[1],
                cat: slugifyCategory(catTitle),
                catTitle,
                sub,
                name,
                note,
                unit,
                step: stepInfo.step,
                defaultQty: 1,
                isWeight: stepInfo.isWeight,
                tags,
                services,
                imageUrl: rawImg
            });
        }

        return buildCatalogModel(parsedItems, imgManifest, []);
    }

    function filterCatalog(catalog, options) {
        const opts = options || {};
        const items = (catalog && Array.isArray(catalog.items)) ? catalog.items : [];
        const categories = (catalog && Array.isArray(catalog.categories)) ? catalog.categories : [];
        const activeCategory = opts.activeCategory || 'all';
        const activeSubgroup = opts.activeSubgroup || 'all';
        const query = cleanText(opts.query).toLowerCase();
        const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
        const isSearchMode = tokens.length > 0;
        const isFavCat = activeCategory === FAVORITES_CAT_ID;
        const searchInScope = Boolean(opts.searchInScope);
        const isScopedSearch = Boolean(isSearchMode && searchInScope && activeCategory !== 'all');
        const favSet = new Set();
        if (opts.favoriteSkus instanceof Set) {
            opts.favoriteSkus.forEach((s) => { const c = cleanText(s); if (c) favSet.add(c); });
        } else if (Array.isArray(opts.favoriteSkus)) {
            opts.favoriteSkus.forEach((s) => { const c = cleanText(s); if (c) favSet.add(c); });
        }

        const catCounts = Object.create(null);
        const allSeen = new Set();
        const favSeen = new Set();
        const catSeen = Object.create(null);
        categories.forEach((c) => {
            catCounts[c.id] = 0;
            catSeen[c.id] = new Set();
        });
        items.forEach((it) => {
            allSeen.add(it.sku);
            if (favSet.has(it.sku)) favSeen.add(it.sku);
            if (!catSeen[it.cat]) catSeen[it.cat] = new Set();
            catSeen[it.cat].add(it.sku);
        });
        catCounts.all = allSeen.size;
        catCounts[FAVORITES_CAT_ID] = favSeen.size;
        Object.keys(catSeen).forEach((cid) => {
            catCounts[cid] = catSeen[cid].size;
        });

        let pool = items;
        const subgroupSet = new Set();
        if (isSearchMode && !isScopedSearch) {
            const seenSearchSkus = new Set();
            pool = items.filter((it) => {
                if (!tokens.every((tk) => it.searchHaystack.indexOf(tk) !== -1)) return false;
                if (seenSearchSkus.has(it.sku)) return false;
                seenSearchSkus.add(it.sku);
                return true;
            });
        } else if (isScopedSearch) {
            if (isFavCat) {
                const seenFavSearch = new Set();
                pool = items.filter((it) => {
                    if (!favSet.has(it.sku)) return false;
                    if (!tokens.every((tk) => it.searchHaystack.indexOf(tk) !== -1)) return false;
                    if (seenFavSearch.has(it.sku)) return false;
                    seenFavSearch.add(it.sku);
                    return true;
                });
            } else {
                const catPool = items.filter((it) => it.cat === activeCategory);
                catPool.forEach((it) => subgroupSet.add(it.sub));
                const useSub = activeSubgroup !== 'all' && subgroupSet.has(activeSubgroup);
                const subPool = useSub ? catPool.filter((it) => it.sub === activeSubgroup) : catPool;
                const seenScoped = new Set();
                pool = subPool.filter((it) => {
                    if (!tokens.every((tk) => it.searchHaystack.indexOf(tk) !== -1)) return false;
                    if (!useSub) {
                        if (seenScoped.has(it.sku)) return false;
                        seenScoped.add(it.sku);
                    }
                    return true;
                });
            }
        } else if (isFavCat) {
            const seenFav = new Set();
            pool = items.filter((it) => {
                if (!favSet.has(it.sku) || seenFav.has(it.sku)) return false;
                seenFav.add(it.sku);
                return true;
            });
        } else if (activeCategory !== 'all') {
            pool = items.filter((it) => it.cat === activeCategory);
            pool.forEach((it) => subgroupSet.add(it.sub));
        } else {
            const seenAllSkus = new Set();
            pool = items.filter((it) => {
                if (seenAllSkus.has(it.sku)) return false;
                seenAllSkus.add(it.sku);
                return true;
            });
        }

        let visibleItems = pool;
        if (!isSearchMode && !isFavCat && activeSubgroup !== 'all' && subgroupSet.has(activeSubgroup)) {
            visibleItems = pool.filter((it) => it.sub === activeSubgroup);
        }

        const sectionOrder = [];
        const sectionBuckets = Object.create(null);
        visibleItems.forEach((it) => {
            const secTitle = (isFavCat || activeCategory === 'all' || (isSearchMode && !isScopedSearch)) ? it.catTitle : it.sub;
            if (!sectionBuckets[secTitle]) {
                sectionBuckets[secTitle] = [];
                sectionOrder.push(secTitle);
            }
            sectionBuckets[secTitle].push(it);
        });

        const sections = sectionOrder.map((title) => ({
            title,
            isKit: !isSearchMode && !isFavCat && activeCategory !== 'all' && /^комплект(?:\s|$)/i.test(title),
            items: sectionBuckets[title]
        }));

        return {
            isSearchMode,
            searchInScope: isScopedSearch,
            isFavoritesView: Boolean(isFavCat && !isSearchMode),
            catCounts,
            subgroups: (!isFavCat && activeCategory !== 'all' && (!isSearchMode || isScopedSearch)) ? Array.from(subgroupSet) : [],
            visibleItems,
            sections
        };
    }

    function buildClipboardText(selectedMap, itemsBySku, mode) {
        const sel = (selectedMap && typeof selectedMap === 'object') ? selectedMap : {};
        const bySku = (itemsBySku && typeof itemsBySku === 'object') ? itemsBySku : {};
        const lines = [];

        Object.keys(sel).forEach((sku) => {
            const item = bySku[sku];
            if (!item) return;
            const amount = roundQty(sel[sku], item.isWeight);
            if (!(amount > 0)) return;
            if (mode === 'sku') {
                lines.push(sku);
            } else {
                lines.push(sku + '\t' + amount);
            }
        });

        return lines.join('\n');
    }

    function base64UrlEncode(bytes) {
        const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
        let bin = '';
        const chunk = 8192;
        for (let i = 0; i < arr.length; i += chunk) {
            bin += String.fromCharCode.apply(null, arr.subarray(i, i + chunk));
        }
        let b64;
        if (typeof btoa === 'function') {
            b64 = btoa(bin);
        } else {
            b64 = Buffer.from(arr).toString('base64');
        }
        return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    }

    function base64UrlDecode(str) {
        let b64 = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
        if (!b64) return new Uint8Array(0);
        while (b64.length % 4) b64 += '=';
        if (typeof atob === 'function') {
            const bin = atob(b64);
            const out = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i += 1) {
                out[i] = bin.charCodeAt(i);
            }
            return out;
        }
        return new Uint8Array(Buffer.from(b64, 'base64'));
    }

    function encodeUtf8(text) {
        if (typeof TextEncoder !== 'undefined') {
            return new TextEncoder().encode(String(text || ''));
        }
        return new Uint8Array(Buffer.from(String(text || ''), 'utf8'));
    }

    function decodeUtf8(bytes) {
        if (typeof TextDecoder !== 'undefined') {
            return new TextDecoder('utf-8').decode(bytes);
        }
        return Buffer.from(bytes).toString('utf8');
    }

    async function deriveAesKey(secretString, subtle) {
        if (!subtle || !secretString) {
            throw new Error('Crypto unavailable');
        }
        const keyBytes = encodeUtf8(String(secretString).trim());
        const hashBuf = await subtle.digest('SHA-256', keyBytes);
        return subtle.importKey(
            'raw',
            hashBuf,
            { name: 'AES-GCM' },
            false,
            ['encrypt', 'decrypt']
        );
    }

    async function encryptString(plainText, secretString, subtle, getRandomValues) {
        if (!subtle || typeof getRandomValues !== 'function') {
            throw new Error('Crypto unavailable');
        }
        const key = await deriveAesKey(secretString, subtle);
        const iv = new Uint8Array(12);
        getRandomValues(iv);
        const ctBuf = await subtle.encrypt(
            { name: 'AES-GCM', iv },
            key,
            encodeUtf8(plainText)
        );
        return base64UrlEncode(iv) + '.' + base64UrlEncode(new Uint8Array(ctBuf));
    }

    async function decryptString(token, secretString, subtle) {
        const parts = String(token || '').trim().split('.');
        if (parts.length !== 2 || !parts[0] || !parts[1]) {
            throw new Error('Invalid encrypted payload');
        }
        const key = await deriveAesKey(secretString, subtle);
        const iv = base64UrlDecode(parts[0]);
        const ct = base64UrlDecode(parts[1]);
        const plainBuf = await subtle.decrypt(
            { name: 'AES-GCM', iv },
            key,
            ct
        );
        return decodeUtf8(new Uint8Array(plainBuf));
    }

    function extractKeyAndParams(searchStr, hashStr) {
        const cleanSearch = String(searchStr || '').replace(/^\?/, '');
        const cleanHash = String(hashStr || '').replace(/^#/, '');
        const sp = new URLSearchParams(cleanSearch);
        const hp = new URLSearchParams(cleanHash);
        return {
            key: (hp.get('k') || sp.get('k') || '').trim(),
            ecsv: (hp.get('ecsv') || sp.get('ecsv') || '').trim(),
            csv: (sp.get('csv') || hp.get('csv') || '').trim(),
            setup: (sp.get('setup') || hp.get('setup') || '').trim(),
            theme: (sp.get('theme') || hp.get('theme') || '').trim(),
            cat: (sp.get('cat') || hp.get('cat') || '').trim()
        };
    }

    function buildSetupOutputs(rawUrl, pageUrl, encryptedUrlToken, accessKey) {
        const csvUrl = normalizeSheetCsvUrl(rawUrl, { allowAnyHttps: false });
        if (!csvUrl) return null;

        const encToken = String(encryptedUrlToken || '').trim();
        const keyStr = String(accessKey || '').trim();
        const configSnippet = "ENCRYPTED_SHEET_URL: '" + encToken + "',";

        let baseUrl = '';
        if (pageUrl) {
            try {
                const parsed = new URL(String(pageUrl));
                if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'file:') {
                    parsed.searchParams.delete('setup');
                    parsed.searchParams.delete('csv');
                    parsed.searchParams.delete('k');
                    parsed.searchParams.delete('ecsv');
                    parsed.hash = '';
                    baseUrl = parsed.toString();
                }
            } catch (err) {
                baseUrl = '';
            }
        }

        let directUrl = '';
        if (keyStr && encToken) {
            directUrl = (baseUrl || '') + '#k=' + encodeURIComponent(keyStr) + '&ecsv=' + encodeURIComponent(encToken);
        } else if (baseUrl) {
            const u = new URL(baseUrl);
            u.searchParams.set('csv', csvUrl);
            directUrl = u.toString();
        } else {
            directUrl = '?csv=' + encodeURIComponent(csvUrl);
        }

        const shortDirectUrl = keyStr
            ? (baseUrl || '') + '#k=' + encodeURIComponent(keyStr)
            : (baseUrl || '');

        return {
            csvUrl,
            configSnippet,
            directUrl,
            shortDirectUrl
        };
    }

    return {
        cleanText,
        slugifyCategory,
        makeShortCategoryTitle,
        FAVORITES_CAT_ID,
        sanitizeExternalUrl,
        sanitizeImageUrl,
        normalizeSheetCsvUrl,
        detectCsvDelimiter,
        parseCsv,
        roundQty,
        buildCatalogModel,
        rowsToCatalog,
        filterCatalog,
        buildClipboardText,
        base64UrlEncode,
        base64UrlDecode,
        deriveAesKey,
        encryptString,
        decryptString,
        extractKeyAndParams,
        buildSetupOutputs
    };
});

// =============================================================================
// БРАУЗЕРНЫЙ ИНТЕРФЕЙС КАТАЛОГА
// =============================================================================
(function (root) {
    'use strict';

    if (typeof document === 'undefined' || !root.HranenieCatalogCore) {
        return;
    }

    const Core = root.HranenieCatalogCore;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const THEME_STORAGE_KEY = 'hc_catalog_theme_v1';
    const SELECTION_STORAGE_KEY = 'hc_catalog_selection_v1';
    const FAVORITES_STORAGE_KEY = 'hc_catalog_favorites_v1';
    const MAX_FAVORITE_SKUS = 200;
    const CSV_CACHE_STORAGE_KEY = 'hc_catalog_csv_cache_v1';
    const ACCESS_KEY_STORAGE_KEY = 'hc_access_key_v1';
    const ECSV_STORAGE_KEY = 'hc_ecsv_v1';

    function createSvgEl(tag, attrs) {
        const el = document.createElementNS(SVG_NS, tag);
        if (attrs) {
            Object.keys(attrs).forEach((key) => {
                el.setAttribute(key, String(attrs[key]));
            });
        }
        return el;
    }

    function createCategoryIcon(catId) {
        const svg = createSvgEl('svg', {
            viewBox: '0 0 24 24',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '1.8',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true'
        });

        if (catId === 'lighting_electric') {
            svg.appendChild(createSvgEl('path', { d: 'M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.7.5 1 1.2 1 2h6c0-.8.3-1.5 1-2A7 7 0 0 0 12 2z' }));
        } else if (catId === 'boxes_org') {
            svg.appendChild(createSvgEl('path', { d: 'M21 8l-9-5-9 5v8l9 5 9-5V8z' }));
            svg.appendChild(createSvgEl('path', { d: 'M3.3 8.2L12 13l8.7-4.8M12 13v8' }));
        } else if (catId === 'furniture_storage') {
            svg.appendChild(createSvgEl('rect', { x: '4', y: '4', width: '16', height: '14', rx: '2' }));
            svg.appendChild(createSvgEl('path', { d: 'M4 11h16M7 18v2M17 18v2M10 7.5h4M10 14.5h4' }));
        } else if (catId === 'walls_mount' || catId === 'timber_coupe') {
            svg.appendChild(createSvgEl('path', { d: 'M4 7h16M4 17h16M8 7v10M16 7v10' }));
        } else if (catId === 'handles_hooks') {
            svg.appendChild(createSvgEl('circle', { cx: '12', cy: '8', r: '4' }));
            svg.appendChild(createSvgEl('path', { d: 'M12 12v7a3 3 0 0 0 6 0' }));
        } else {
            svg.appendChild(createSvgEl('path', { d: 'M14.7 6.3a4 4 0 0 0-5.4 5.4l-5.6 5.6a2 2 0 1 0 2.8 2.8l5.6-5.6a4 4 0 0 0 5.4-5.4l-2.3 2.3-2.8-2.8 2.3-2.3z' }));
        }
        return svg;
    }

    function createCopyMiniIcon() {
        const svg = createSvgEl('svg', {
            viewBox: '0 0 24 24',
            width: '13',
            height: '13',
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true'
        });
        svg.appendChild(createSvgEl('rect', { x: '9', y: '9', width: '13', height: '13', rx: '2' }));
        svg.appendChild(createSvgEl('path', { d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' }));
        return svg;
    }

    function createStarIcon(size, filled) {
        const svg = createSvgEl('svg', {
            viewBox: '0 0 24 24',
            width: String(size || 14),
            height: String(size || 14),
            fill: filled ? 'currentColor' : 'none',
            stroke: 'currentColor',
            'stroke-width': '2',
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
            'aria-hidden': 'true'
        });
        svg.appendChild(createSvgEl('polygon', {
            points: '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2'
        }));
        return svg;
    }

    function normalizeFavoriteSkus(raw) {
        let parsed = raw;
        if (typeof raw === 'string') {
            try { parsed = JSON.parse(raw); } catch (err) { parsed = []; }
        }
        const arr = (parsed && Array.isArray(parsed.skus)) ? parsed.skus : (Array.isArray(parsed) ? parsed : []);
        const seen = new Set();
        const out = [];
        for (let i = 0; i < arr.length; i += 1) {
            const m = String(arr[i] || '').match(/\b(\d{8})\b/);
            if (!m || seen.has(m[1])) continue;
            seen.add(m[1]);
            out.push(m[1]);
            if (out.length >= MAX_FAVORITE_SKUS) break;
        }
        return out;
    }

    function safeStorageGet(storage, key) {
        try {
            return storage.getItem(key);
        } catch (err) {
            return null;
        }
    }

    function safeStorageSet(storage, key, val) {
        try {
            storage.setItem(key, val);
        } catch (err) {
            // Игнорируем ограничения квоты/приватного режима
        }
    }

    function copyTextToClipboard(text) {
        if (!text) return Promise.resolve(false);
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
        }
        return Promise.resolve(fallbackCopy(text));
    }

    function fallbackCopy(text) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            document.body.removeChild(ta);
            return Boolean(ok);
        } catch (err) {
            return false;
        }
    }

    function formatClockTime(ts) {
        const d = new Date(ts || Date.now());
        const hh = String(d.getHours()).padStart(2, '0');
        const mm = String(d.getMinutes()).padStart(2, '0');
        return hh + ':' + mm;
    }

    async function decryptBundleWithKey(bundleToken, key) {
        const subtle = root.crypto && root.crypto.subtle;
        if (!subtle) {
            throw new Error('NO_WEBCRYPTO');
        }
        const jsonStr = await Core.decryptString(bundleToken, key, subtle);
        const parsed = JSON.parse(jsonStr);
        if (!parsed || !parsed.fallbackData || !Array.isArray(parsed.fallbackData.items)) {
            throw new Error('BAD_BUNDLE');
        }
        return parsed;
    }

    function scrubKeyFromAddressBar() {
        try {
            if (!root.history || typeof root.history.replaceState !== 'function' || !root.location) {
                return;
            }
            const u = new URL(root.location.href);
            u.searchParams.delete('k');
            u.searchParams.delete('ecsv');
            const cleanHashParams = new URLSearchParams(String(u.hash || '').replace(/^#/, ''));
            cleanHashParams.delete('k');
            cleanHashParams.delete('ecsv');
            const nextHash = cleanHashParams.toString();
            u.hash = nextHash ? '#' + nextHash : '';
            root.history.replaceState(null, '', u.toString());
        } catch (err) {
            // Ignore history restrictions
        }
    }

    async function initApp() {
        const cfg = root.HRANENIE_CATALOG_CONFIG || {};
        const encryptedBundle = root.HRANENIE_ENCRYPTED_BUNDLE || {};
        const urlParams = Core.extractKeyAndParams(
            root.location ? root.location.search : '',
            root.location ? root.location.hash : ''
        );

        const lockScreen = document.getElementById('hc-lock-screen');
        const lockForm = document.getElementById('hc-lock-form');
        const lockInput = document.getElementById('hc-lock-input');
        const lockError = document.getElementById('hc-lock-error');
        const appShell = document.getElementById('hc-app-shell');
        const selectionBar = document.getElementById('hc-selection-bar');

        function applyInitialTheme() {
            const savedTheme = safeStorageGet(root.localStorage, THEME_STORAGE_KEY);
            const initialTheme = (urlParams.theme === 'dark' || urlParams.theme === 'light')
                ? urlParams.theme
                : (savedTheme || (cfg.DEFAULT_THEME === 'dark' ? 'dark' : 'light'));
            document.documentElement.setAttribute('data-theme', initialTheme === 'dark' ? 'dark' : 'light');
        }
        applyInitialTheme();

        function showLockError(msg) {
            lockError.textContent = Core.cleanText(msg);
            lockError.hidden = !msg;
        }

        if (!root.crypto || !root.crypto.subtle) {
            showLockError('Открой страницу по HTTPS (GitHub Pages) или через локальный сервер.');
            return;
        }

        if (!encryptedBundle || !encryptedBundle.data) {
            showLockError('Не загружен файл данных приложения.');
            return;
        }

        let accessKey = urlParams.key || safeStorageGet(root.localStorage, ACCESS_KEY_STORAGE_KEY) || '';
        if (urlParams.key) {
            scrubKeyFromAddressBar();
        }

        let bundle = null;
        if (accessKey) {
            try {
                bundle = await decryptBundleWithKey(encryptedBundle.data, accessKey);
            } catch (err) {
                bundle = null;
                if (!urlParams.key) {
                    safeStorageSet(root.localStorage, ACCESS_KEY_STORAGE_KEY, '');
                }
            }
        }

        if (!bundle) {
            if (urlParams.key) {
                showLockError('Ключ из ссылки не подошёл. Введи верный ключ доступа.');
            }
            bundle = await new Promise((resolve) => {
                lockForm.addEventListener('submit', async (event) => {
                    event.preventDefault();
                    const candidate = String(lockInput.value || '').trim();
                    if (!candidate) {
                        showLockError('Введи ключ доступа.');
                        return;
                    }
                    showLockError('');
                    try {
                        const dec = await decryptBundleWithKey(encryptedBundle.data, candidate);
                        accessKey = candidate;
                        resolve(dec);
                    } catch (err) {
                        showLockError('Неверный ключ доступа.');
                    }
                });
            });
        }

        safeStorageSet(root.localStorage, ACCESS_KEY_STORAGE_KEY, accessKey);
        lockScreen.hidden = true;
        appShell.hidden = false;
        selectionBar.hidden = false;

        const meta = (bundle && bundle.meta && typeof bundle.meta === 'object') ? bundle.meta : {};
        const manifest = (bundle && bundle.imgManifest && typeof bundle.imgManifest === 'object') ? bundle.imgManifest : {};
        const fallbackRaw = bundle.fallbackData;

        const dom = {
            backLink: document.getElementById('hc-back-link'),
            backLabel: document.getElementById('hc-back-label'),
            title: document.getElementById('hc-title'),
            subtitle: document.getElementById('hc-subtitle'),
            sourceBadge: document.getElementById('hc-source-badge'),
            refreshBtn: document.getElementById('hc-refresh-btn'),
            themeBtn: document.getElementById('hc-theme-btn'),
            iconSun: document.getElementById('hc-theme-icon-sun'),
            iconMoon: document.getElementById('hc-theme-icon-moon'),
            searchInput: document.getElementById('hc-search-input'),
            searchClear: document.getElementById('hc-search-clear'),
            searchScopeBtn: document.getElementById('hc-search-scope-btn'),
            matchCounter: document.getElementById('hc-match-counter'),
            catTabs: document.getElementById('hc-cat-tabs'),
            subChips: document.getElementById('hc-sub-chips'),
            main: document.getElementById('hc-catalog-main'),
            openListBtn: document.getElementById('hc-open-list-btn'),
            selectedCount: document.getElementById('hc-selected-count'),
            dockSummary: document.getElementById('hc-dock-summary'),
            copyTabBtn: document.getElementById('hc-copy-tab-btn'),
            copySkuBtn: document.getElementById('hc-copy-sku-btn'),
            clearListBtn: document.getElementById('hc-clear-list-btn'),
            listModal: document.getElementById('hc-list-modal'),
            listCloseBtn: document.getElementById('hc-list-close-btn'),
            listBody: document.getElementById('hc-list-modal-body'),
            modalClearBtn: document.getElementById('hc-modal-clear-btn'),
            modalCopySkuBtn: document.getElementById('hc-modal-copy-sku-btn'),
            modalCopyTabBtn: document.getElementById('hc-modal-copy-tab-btn'),
            lightboxModal: document.getElementById('hc-lightbox-modal'),
            lightboxSub: document.getElementById('hc-lightbox-sub'),
            lightboxTitle: document.getElementById('hc-lightbox-title'),
            lightboxCloseBtn: document.getElementById('hc-lightbox-close-btn'),
            lightboxImg: document.getElementById('hc-lightbox-img'),
            lightboxNote: document.getElementById('hc-lightbox-note'),
            lightboxSkuBtn: document.getElementById('hc-lightbox-sku-btn'),
            lightboxFavBtn: document.getElementById('hc-lightbox-fav-btn'),
            lightboxExtLink: document.getElementById('hc-lightbox-ext-link'),
            lightboxAddBtn: document.getElementById('hc-lightbox-add-btn'),
            setupModal: document.getElementById('hc-setup-modal'),
            setupCloseBtn: document.getElementById('hc-setup-close-btn'),
            setupUrlInput: document.getElementById('hc-setup-url-input'),
            setupTestBtn: document.getElementById('hc-setup-test-btn'),
            setupStatus: document.getElementById('hc-setup-status'),
            setupResult: document.getElementById('hc-setup-result'),
            setupConfigLine: document.getElementById('hc-setup-config-line'),
            setupCopyConfigBtn: document.getElementById('hc-setup-copy-config-btn'),
            setupDirectLink: document.getElementById('hc-setup-direct-link'),
            setupCopyLinkBtn: document.getElementById('hc-setup-copy-link-btn'),
            setupApplyBtn: document.getElementById('hc-setup-apply-btn'),
            toastRegion: document.getElementById('hc-toast-region')
        };

        let decryptedUrlCsv = '';
        if (urlParams.ecsv) {
            try {
                const rawDec = await Core.decryptString(urlParams.ecsv, accessKey, root.crypto.subtle);
                decryptedUrlCsv = Core.normalizeSheetCsvUrl(rawDec, { allowAnyHttps: false });
                if (decryptedUrlCsv) {
                    safeStorageSet(root.localStorage, ECSV_STORAGE_KEY, urlParams.ecsv);
                }
            } catch (err) {
                decryptedUrlCsv = '';
            }
        }

        let decryptedCfgCsv = '';
        if (cfg.ENCRYPTED_SHEET_URL) {
            try {
                const rawCfgDec = await Core.decryptString(cfg.ENCRYPTED_SHEET_URL, accessKey, root.crypto.subtle);
                decryptedCfgCsv = Core.normalizeSheetCsvUrl(rawCfgDec, { allowAnyHttps: true });
            } catch (err) {
                decryptedCfgCsv = '';
            }
        }

        let decryptedSavedCsv = '';
        const savedEcsvToken = safeStorageGet(root.localStorage, ECSV_STORAGE_KEY);
        if (savedEcsvToken) {
            try {
                const rawSavedDec = await Core.decryptString(savedEcsvToken, accessKey, root.crypto.subtle);
                decryptedSavedCsv = Core.normalizeSheetCsvUrl(rawSavedDec, { allowAnyHttps: false });
            } catch (err) {
                decryptedSavedCsv = '';
                safeStorageSet(root.localStorage, ECSV_STORAGE_KEY, '');
            }
        }

        const plainUrlCsv = Core.normalizeSheetCsvUrl(urlParams.csv || '', { allowAnyHttps: false });
        const plainCfgCsv = Core.normalizeSheetCsvUrl(cfg.GOOGLE_SHEET_CSV_URL || '', { allowAnyHttps: true });
        let effectiveCsvUrl = decryptedUrlCsv || decryptedCfgCsv || decryptedSavedCsv || plainUrlCsv || plainCfgCsv;
        const setupParam = urlParams.setup;

        const baseCatalog = Core.buildCatalogModel(fallbackRaw.items, manifest, fallbackRaw.categories);
        const paramCat = Core.cleanText(urlParams.cat || '');
        const initialCat = (paramCat === Core.FAVORITES_CAT_ID || (paramCat && baseCatalog.categories.some((c) => c.id === paramCat))) ? paramCat : 'all';

        const state = {
            accessKey,
            catalog: baseCatalog,
            activeCategory: initialCat,
            activeSubgroup: 'all',
            query: '',
            searchInScope: false,
            favorites: new Set(normalizeFavoriteSkus(safeStorageGet(root.localStorage, FAVORITES_STORAGE_KEY))),
            selected: Object.create(null),
            lightboxSku: '',
            searchTimer: null,
            verifiedSetup: null,
            setupEncryptSeq: 0
        };

        // Шапка из расшифрованных метаданных
        if (meta.siteTitle) {
            dom.title.textContent = Core.cleanText(meta.siteTitle);
            document.title = Core.cleanText(meta.siteTitle);
        }
        if (meta.siteSubtitle) {
            dom.subtitle.textContent = Core.cleanText(meta.siteSubtitle);
        }
        const safeBackUrl = Core.sanitizeExternalUrl(meta.portalBackUrl || '', '');
        if (safeBackUrl) {
            dom.backLink.href = safeBackUrl;
            dom.backLink.hidden = false;
        } else {
            dom.backLink.hidden = true;
        }
        if (meta.portalBackLabel) {
            dom.backLabel.textContent = Core.cleanText(meta.portalBackLabel);
        }

        function showToast(message, isWarn) {
            const toast = document.createElement('div');
            toast.className = 'hc-toast' + (isWarn ? ' is-warn' : '');
            toast.textContent = Core.cleanText(message);
            dom.toastRegion.appendChild(toast);
            setTimeout(() => {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
            }, 2400);
        }

        function applyTheme(theme) {
            const safeTheme = theme === 'dark' ? 'dark' : 'light';
            document.documentElement.setAttribute('data-theme', safeTheme);
            dom.iconSun.hidden = safeTheme === 'dark';
            dom.iconMoon.hidden = safeTheme !== 'dark';
            safeStorageSet(root.localStorage, THEME_STORAGE_KEY, safeTheme);
        }

        const savedTheme = safeStorageGet(root.localStorage, THEME_STORAGE_KEY);
        const initialTheme = (urlParams.theme === 'dark' || urlParams.theme === 'light')
            ? urlParams.theme
            : (savedTheme || (cfg.DEFAULT_THEME === 'dark' ? 'dark' : 'light'));
        applyTheme(initialTheme);

        // Восстанавливаем список выбранных позиций из sessionStorage
        try {
            const rawSel = safeStorageGet(root.sessionStorage, SELECTION_STORAGE_KEY);
            if (rawSel) {
                const parsedSel = JSON.parse(rawSel);
                if (parsedSel && typeof parsedSel === 'object') {
                    Object.keys(parsedSel).forEach((sku) => {
                        const item = state.catalog.itemsBySku[sku];
                        const qty = Number(parsedSel[sku]);
                        if (item && qty > 0) {
                            state.selected[sku] = Core.roundQty(qty, item.isWeight);
                        }
                    });
                }
            }
        } catch (err) {
            // Пропускаем битый JSON
        }

        function persistSelection() {
            safeStorageSet(root.sessionStorage, SELECTION_STORAGE_KEY, JSON.stringify(state.selected));
        }

        function persistFavorites() {
            safeStorageSet(root.localStorage, FAVORITES_STORAGE_KEY, JSON.stringify({
                skus: Array.from(state.favorites),
                ts: Date.now()
            }));
        }

        function syncLightboxFavBtn() {
            if (!dom.lightboxFavBtn || !state.lightboxSku) return;
            const isFav = state.favorites.has(state.lightboxSku);
            dom.lightboxFavBtn.classList.toggle('is-fav', isFav);
            dom.lightboxFavBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
            dom.lightboxFavBtn.textContent = '';
            dom.lightboxFavBtn.appendChild(createStarIcon(14, isFav));
            const lbl = document.createElement('span');
            lbl.textContent = isFav ? 'В избранном' : 'В избранное';
            dom.lightboxFavBtn.appendChild(lbl);
        }

        function updateCardFavButtons(sku) {
            const isFav = state.favorites.has(sku);
            const btns = dom.main.querySelectorAll('button[data-action="toggle-fav"][data-sku="' + sku + '"]');
            btns.forEach((btn) => {
                btn.classList.toggle('is-fav', isFav);
                btn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
                const titleTxt = isFav ? 'Убрать из избранного' : 'Добавить в избранное';
                btn.setAttribute('aria-label', titleTxt);
                btn.title = titleTxt;
                btn.textContent = '';
                btn.appendChild(createStarIcon(15, isFav));
            });
            const favTabCntEl = dom.catTabs.querySelector('.hc-cat-tab.is-fav-tab .hc-tab-count');
            if (favTabCntEl) {
                let liveFavCnt = 0;
                state.favorites.forEach((favSku) => {
                    if (state.catalog.itemsBySku[favSku]) liveFavCnt += 1;
                });
                favTabCntEl.textContent = String(liveFavCnt);
            }
        }

        function toggleFavorite(sku) {
            const clean = Core.cleanText(sku);
            if (!clean) return;
            let added = false;
            if (state.favorites.has(clean)) {
                state.favorites.delete(clean);
            } else {
                if (state.favorites.size >= MAX_FAVORITE_SKUS) {
                    const oldest = state.favorites.values().next().value;
                    if (oldest) state.favorites.delete(oldest);
                }
                state.favorites.add(clean);
                added = true;
            }
            persistFavorites();
            if (state.activeCategory === Core.FAVORITES_CAT_ID) {
                renderCatalog();
            } else {
                updateCardFavButtons(clean);
            }
            syncLightboxFavBtn();
            showToast(added ? 'Добавлено в избранное' : 'Убрано из избранного');
        }

        function setSourceBadge(text, variant) {
            dom.sourceBadge.textContent = Core.cleanText(text);
            dom.sourceBadge.classList.remove('is-live', 'is-warn');
            if (variant === 'live') dom.sourceBadge.classList.add('is-live');
            if (variant === 'warn') dom.sourceBadge.classList.add('is-warn');
        }

        function buildExtProductUrl(sku) {
            const tpl = Core.cleanText(meta.siteSearchUrlTemplate);
            if (!tpl) return '';
            return Core.sanitizeExternalUrl(tpl.replace('{sku}', encodeURIComponent(sku)), '');
        }

        function createActionsControl(item, qty) {
            const wrap = document.createElement('div');
            wrap.className = 'hc-card-actions';

            if (qty > 0) {
                const stepper = document.createElement('div');
                stepper.className = 'hc-stepper';

                const minusBtn = document.createElement('button');
                minusBtn.type = 'button';
                minusBtn.className = 'hc-step-btn';
                minusBtn.setAttribute('data-action', 'dec');
                minusBtn.setAttribute('data-sku', item.sku);
                minusBtn.setAttribute('aria-label', 'Уменьшить количество');
                minusBtn.textContent = '-';

                const valEl = document.createElement('span');
                valEl.className = 'hc-step-val';
                valEl.textContent = qty + ' ' + item.unit;

                const plusBtn = document.createElement('button');
                plusBtn.type = 'button';
                plusBtn.className = 'hc-step-btn';
                plusBtn.setAttribute('data-action', 'inc');
                plusBtn.setAttribute('data-sku', item.sku);
                plusBtn.setAttribute('aria-label', 'Увеличить количество');
                plusBtn.textContent = '+';

                stepper.appendChild(minusBtn);
                stepper.appendChild(valEl);
                stepper.appendChild(plusBtn);
                wrap.appendChild(stepper);
            } else {
                const addBtn = document.createElement('button');
                addBtn.type = 'button';
                addBtn.className = 'hc-add-btn';
                addBtn.setAttribute('data-action', 'add');
                addBtn.setAttribute('data-sku', item.sku);
                addBtn.textContent = '+ В список';
                wrap.appendChild(addBtn);
            }
            return wrap;
        }

        function createCardElement(item) {
            const qty = Number(state.selected[item.sku]) || 0;
            const card = document.createElement('article');
            card.className = 'hc-card' + (qty > 0 ? ' is-selected' : '');
            card.setAttribute('data-sku', item.sku);

            if (item.imageUrl) {
                const thumbBtn = document.createElement('button');
                thumbBtn.type = 'button';
                thumbBtn.className = 'hc-thumb-wrap hc-thumb-btn';
                thumbBtn.setAttribute('data-action', 'lightbox');
                thumbBtn.setAttribute('data-sku', item.sku);
                thumbBtn.title = 'Увеличить фото';

                const img = document.createElement('img');
                img.className = 'hc-thumb-img';
                img.src = item.imageUrl;
                img.alt = item.name;
                img.loading = 'lazy';
                img.decoding = 'async';
                img.addEventListener('error', function handleImgError() {
                    const fallbackBox = document.createElement('div');
                    fallbackBox.className = 'hc-thumb-wrap hc-thumb-placeholder';
                    fallbackBox.setAttribute('aria-hidden', 'true');
                    fallbackBox.appendChild(createCategoryIcon(item.cat));
                    if (thumbBtn.parentNode) {
                        thumbBtn.parentNode.replaceChild(fallbackBox, thumbBtn);
                    }
                });

                thumbBtn.appendChild(img);
                card.appendChild(thumbBtn);
            } else {
                const placeholder = document.createElement('div');
                placeholder.className = 'hc-thumb-wrap hc-thumb-placeholder';
                placeholder.setAttribute('aria-hidden', 'true');
                placeholder.appendChild(createCategoryIcon(item.cat));
                card.appendChild(placeholder);
            }

            const body = document.createElement('div');
            body.className = 'hc-card-body';

            const cardHead = document.createElement('div');
            cardHead.className = 'hc-card-head';

            const titleEl = document.createElement('h3');
            titleEl.className = 'hc-card-title';
            titleEl.textContent = item.name;
            titleEl.title = item.name;
            cardHead.appendChild(titleEl);

            const isFav = state.favorites.has(item.sku);
            const favBtn = document.createElement('button');
            favBtn.type = 'button';
            favBtn.className = 'hc-fav-btn' + (isFav ? ' is-fav' : '');
            favBtn.setAttribute('data-action', 'toggle-fav');
            favBtn.setAttribute('data-sku', item.sku);
            favBtn.setAttribute('aria-pressed', isFav ? 'true' : 'false');
            favBtn.setAttribute('aria-label', isFav ? 'Убрать из избранного' : 'Добавить в избранное');
            favBtn.title = isFav ? 'Убрать из избранного' : 'Добавить в избранное';
            favBtn.appendChild(createStarIcon(15, isFav));
            cardHead.appendChild(favBtn);

            body.appendChild(cardHead);

            if (item.note) {
                const noteEl = document.createElement('p');
                noteEl.className = 'hc-card-note';
                noteEl.textContent = item.note;
                body.appendChild(noteEl);
            }

            if (Array.isArray(item.services) && item.services.length > 0) {
                const srvEl = document.createElement('div');
                srvEl.className = 'hc-service-pill';
                srvEl.textContent = 'Услуга: ' + item.services.join(' / ');
                body.appendChild(srvEl);
            }

            const metaRow = document.createElement('div');
            metaRow.className = 'hc-card-meta-row';

            const badges = document.createElement('div');
            badges.className = 'hc-card-badges';

            const skuBtn = document.createElement('button');
            skuBtn.type = 'button';
            skuBtn.className = 'hc-sku-btn';
            skuBtn.setAttribute('data-action', 'copy-sku');
            skuBtn.setAttribute('data-sku', item.sku);
            skuBtn.title = 'Кликни, чтобы скопировать артикул';
            skuBtn.appendChild(createCopyMiniIcon());
            const skuTxt = document.createElement('span');
            skuTxt.textContent = item.sku;
            skuBtn.appendChild(skuTxt);
            badges.appendChild(skuBtn);

            const extUrl = buildExtProductUrl(item.sku);
            if (extUrl) {
                const extLink = document.createElement('a');
                extLink.className = 'hc-ext-link';
                extLink.href = extUrl;
                extLink.target = '_blank';
                extLink.rel = 'noopener noreferrer';
                extLink.title = 'Открыть карточку товара';
                extLink.textContent = 'На сайте ↗';
                badges.appendChild(extLink);
            }

            metaRow.appendChild(badges);
            metaRow.appendChild(createActionsControl(item, qty));
            body.appendChild(metaRow);
            card.appendChild(body);
            return card;
        }

        function updateCardSelectionState(sku) {
            const item = state.catalog.itemsBySku[sku];
            if (!item) return;
            const qty = Number(state.selected[sku]) || 0;
            const cards = dom.main.querySelectorAll('.hc-card[data-sku="' + sku + '"]');
            cards.forEach((card) => {
                card.classList.toggle('is-selected', qty > 0);
                const oldActions = card.querySelector('.hc-card-actions');
                if (oldActions && oldActions.parentNode) {
                    oldActions.parentNode.replaceChild(createActionsControl(item, qty), oldActions);
                }
            });
        }

        function renderDock() {
            const selectedSkus = Object.keys(state.selected).filter((sku) => state.catalog.itemsBySku[sku] && state.selected[sku] > 0);
            const count = selectedSkus.length;
            dom.selectedCount.textContent = String(count);
            dom.copyTabBtn.disabled = count === 0;
            dom.copySkuBtn.disabled = count === 0;
            dom.clearListBtn.disabled = count === 0;

            if (count === 0) {
                dom.dockSummary.textContent = 'Выбери позиции кнопкой + или кликни по артикулу, чтобы скопировать';
            } else {
                const sample = selectedSkus.slice(0, 3).map((sku) => sku + ' (' + state.selected[sku] + ')').join(', ');
                const tail = count > 3 ? ' и ещё ' + (count - 3) : '';
                dom.dockSummary.textContent = 'Выбрано поз.: ' + count + ' - ' + sample + tail;
            }
        }

        function renderListModalBody() {
            while (dom.listBody.firstChild) dom.listBody.removeChild(dom.listBody.firstChild);

            const selectedSkus = Object.keys(state.selected).filter((sku) => state.catalog.itemsBySku[sku] && state.selected[sku] > 0);
            dom.modalClearBtn.disabled = selectedSkus.length === 0;
            dom.modalCopySkuBtn.disabled = selectedSkus.length === 0;
            dom.modalCopyTabBtn.disabled = selectedSkus.length === 0;

            if (selectedSkus.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'hc-empty';
                const t = document.createElement('p');
                t.className = 'hc-empty-title';
                t.textContent = 'Список пока пуст';
                const s = document.createElement('p');
                s.className = 'hc-empty-sub';
                s.textContent = 'Добавляй нужные товары кнопкой "+ В список" на карточках.';
                empty.appendChild(t);
                empty.appendChild(s);
                dom.listBody.appendChild(empty);
                return;
            }

            selectedSkus.forEach((sku) => {
                const item = state.catalog.itemsBySku[sku];
                const qty = state.selected[sku];

                const row = document.createElement('div');
                row.className = 'hc-list-row';

                const info = document.createElement('div');
                info.className = 'hc-list-row-info';

                const nameEl = document.createElement('div');
                nameEl.className = 'hc-list-row-name';
                nameEl.textContent = item.name;

                const metaEl = document.createElement('div');
                metaEl.className = 'hc-list-row-sku';
                metaEl.textContent = 'Арт. ' + item.sku + ' · ' + item.catTitle;

                info.appendChild(nameEl);
                info.appendChild(metaEl);

                const controls = document.createElement('div');
                controls.className = 'hc-list-row-controls';
                controls.appendChild(createActionsControl(item, qty));

                const delBtn = document.createElement('button');
                delBtn.type = 'button';
                delBtn.className = 'hc-btn hc-btn-icon hc-btn-ghost';
                delBtn.setAttribute('data-action', 'remove');
                delBtn.setAttribute('data-sku', item.sku);
                delBtn.title = 'Убрать из списка';
                delBtn.textContent = '×';
                controls.appendChild(delBtn);

                row.appendChild(info);
                row.appendChild(controls);
                dom.listBody.appendChild(row);
            });

            const preview = document.createElement('div');
            preview.className = 'hc-preview-box';
            preview.textContent = Core.buildClipboardText(state.selected, state.catalog.itemsBySku, 'tab');
            dom.listBody.appendChild(preview);
        }

        function renderCatalog() {
            if (state.activeCategory === 'all') {
                state.searchInScope = false;
            }
            const activeCatMeta = state.activeCategory === Core.FAVORITES_CAT_ID
                ? { id: Core.FAVORITES_CAT_ID, title: 'Избранное', shortTitle: 'Избранное' }
                : (state.catalog.categories.find((c) => c.id === state.activeCategory) || null);
            const activeCatTitle = activeCatMeta ? activeCatMeta.title : '';

            const filtered = Core.filterCatalog(state.catalog, {
                activeCategory: state.activeCategory,
                activeSubgroup: state.activeSubgroup,
                query: state.query,
                searchInScope: state.searchInScope,
                favoriteSkus: state.favorites
            });

            if (state.activeSubgroup !== 'all' && !filtered.subgroups.includes(state.activeSubgroup)) {
                state.activeSubgroup = 'all';
            }

            dom.matchCounter.textContent = 'Показано: ' + filtered.visibleItems.length;
            dom.searchClear.hidden = !state.query;
            const kbdEl = dom.searchInput.parentNode ? dom.searchInput.parentNode.querySelector('.hc-search-kbd') : null;
            if (kbdEl) kbdEl.hidden = Boolean(state.query);

            if (dom.searchScopeBtn) {
                const canScope = state.activeCategory !== 'all';
                dom.searchScopeBtn.classList.toggle('is-scoped', canScope && state.searchInScope);
                dom.searchScopeBtn.disabled = !canScope;
                if (canScope && state.searchInScope) {
                    dom.searchScopeBtn.textContent = (state.activeSubgroup !== 'all') ? 'В подгруппе' : 'В разделе';
                    dom.searchScopeBtn.title = 'Поиск идёт только в выбранном разделе или подгруппе. Нажми, чтобы искать по всему каталогу';
                } else {
                    dom.searchScopeBtn.textContent = 'Поиск: везде';
                    dom.searchScopeBtn.title = canScope
                        ? 'Сейчас поиск идёт по всему каталогу. Нажми, чтобы искать только в «' + activeCatTitle + '»'
                        : 'Сейчас поиск идёт по всему каталогу. Выбери раздел или Избранное, чтобы искать только внутри них';
                }
            }
            if (dom.searchInput) {
                if (state.activeCategory !== 'all' && state.searchInScope) {
                    dom.searchInput.placeholder = state.activeSubgroup !== 'all'
                        ? 'Поиск в подгруппе «' + state.activeSubgroup + '»...'
                        : 'Поиск в разделе «' + activeCatTitle + '»...';
                } else {
                    dom.searchInput.placeholder = 'Поиск по названию, артикулу, подсказке (нажми / для быстрого ввода)...';
                }
            }

            // Вкладки категорий (+ Избранное первой)
            while (dom.catTabs.firstChild) dom.catTabs.removeChild(dom.catTabs.firstChild);

            const favCnt = filtered.catCounts[Core.FAVORITES_CAT_ID] || 0;
            const isFavTabActive = (!filtered.isSearchMode || filtered.searchInScope) && state.activeCategory === Core.FAVORITES_CAT_ID;
            const favTab = document.createElement('button');
            favTab.type = 'button';
            favTab.className = 'hc-cat-tab is-fav-tab' + (isFavTabActive ? ' is-active' : '');
            favTab.setAttribute('data-cat', Core.FAVORITES_CAT_ID);
            const favStar = document.createElement('span');
            favStar.className = 'hc-tab-star';
            favStar.appendChild(createStarIcon(12, isFavTabActive || favCnt > 0));
            favTab.appendChild(favStar);
            const favTxt = document.createElement('span');
            favTxt.textContent = 'Избранное';
            favTab.appendChild(favTxt);
            const favBadge = document.createElement('span');
            favBadge.className = 'hc-tab-count';
            favBadge.textContent = String(favCnt);
            favTab.appendChild(favBadge);
            dom.catTabs.appendChild(favTab);

            const allTab = document.createElement('button');
            allTab.type = 'button';
            allTab.className = 'hc-cat-tab' + (state.activeCategory === 'all' && !filtered.isSearchMode ? ' is-active' : '');
            allTab.setAttribute('data-cat', 'all');
            allTab.textContent = 'Все ';
            const allCount = document.createElement('span');
            allCount.className = 'hc-tab-count';
            allCount.textContent = String(filtered.catCounts.all || 0);
            allTab.appendChild(allCount);
            dom.catTabs.appendChild(allTab);

            state.catalog.categories.forEach((cat) => {
                const cnt = filtered.catCounts[cat.id] || 0;
                if (cnt === 0) return;
                const tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'hc-cat-tab' + ((!filtered.isSearchMode || filtered.searchInScope) && state.activeCategory === cat.id ? ' is-active' : '');
                tab.setAttribute('data-cat', cat.id);
                tab.textContent = cat.shortTitle + ' ';
                const badge = document.createElement('span');
                badge.className = 'hc-tab-count';
                badge.textContent = String(cnt);
                tab.appendChild(badge);
                dom.catTabs.appendChild(tab);
            });

            // Чипы подгрупп
            while (dom.subChips.firstChild) dom.subChips.removeChild(dom.subChips.firstChild);
            if ((!filtered.isSearchMode || filtered.searchInScope) && filtered.subgroups.length > 1) {
                dom.subChips.hidden = false;
                const allSub = document.createElement('button');
                allSub.type = 'button';
                allSub.className = 'hc-sub-chip' + (state.activeSubgroup === 'all' ? ' is-active' : '');
                allSub.setAttribute('data-sub', 'all');
                allSub.textContent = 'Все подгруппы';
                dom.subChips.appendChild(allSub);

                filtered.subgroups.forEach((sub) => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'hc-sub-chip' + (state.activeSubgroup === sub ? ' is-active' : '');
                    chip.setAttribute('data-sub', sub);
                    chip.textContent = sub;
                    dom.subChips.appendChild(chip);
                });
            } else {
                dom.subChips.hidden = true;
            }

            // Основная сетка
            while (dom.main.firstChild) dom.main.removeChild(dom.main.firstChild);

            if (filtered.visibleItems.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'hc-empty';

                const t = document.createElement('h2');
                t.className = 'hc-empty-title';
                const s = document.createElement('p');
                s.className = 'hc-empty-sub';
                const actionBtn = document.createElement('button');
                actionBtn.type = 'button';
                actionBtn.className = 'hc-btn hc-btn-primary';

                if (state.activeCategory === Core.FAVORITES_CAT_ID && !filtered.isSearchMode) {
                    t.textContent = 'В избранном пока пусто';
                    s.textContent = 'Нажми на звёздочку на любой карточке товара, чтобы закрепить ходовые позиции в этой вкладке.';
                    actionBtn.textContent = 'Перейти ко всем товарам';
                    actionBtn.addEventListener('click', () => {
                        state.activeCategory = 'all';
                        state.activeSubgroup = 'all';
                        state.searchInScope = false;
                        renderCatalog();
                    });
                } else if (filtered.searchInScope) {
                    t.textContent = 'В этом разделе ничего не нашлось';
                    s.textContent = state.activeSubgroup !== 'all'
                        ? 'В подгруппе «' + state.activeSubgroup + '» нет совпадений. Можно расширить поиск на весь каталог.'
                        : 'В разделе «' + activeCatTitle + '» нет совпадений. Можно расширить поиск на весь каталог.';
                    actionBtn.textContent = 'Искать по всем разделам';
                    actionBtn.addEventListener('click', () => {
                        state.searchInScope = false;
                        renderCatalog();
                    });
                } else {
                    t.textContent = 'Ничего не нашлось';
                    s.textContent = 'Попробуй другое слово, артикул или сбрось фильтр поиска.';
                    actionBtn.textContent = 'Сбросить поиск';
                    actionBtn.addEventListener('click', () => {
                        state.query = '';
                        dom.searchInput.value = '';
                        state.activeCategory = 'all';
                        state.activeSubgroup = 'all';
                        state.searchInScope = false;
                        renderCatalog();
                    });
                }

                empty.appendChild(t);
                empty.appendChild(s);
                empty.appendChild(actionBtn);
                dom.main.appendChild(empty);
                renderDock();
                return;
            }

            const frag = document.createDocumentFragment();
            filtered.sections.forEach((sec) => {
                const sectionEl = document.createElement('section');
                sectionEl.className = 'hc-section';

                const head = document.createElement('div');
                head.className = 'hc-section-head';

                const h2 = document.createElement('h2');
                h2.className = 'hc-section-title';
                h2.textContent = sec.title;

                const rightWrap = document.createElement('div');
                rightWrap.className = 'hc-section-right';

                const cnt = document.createElement('span');
                cnt.className = 'hc-section-count';
                cnt.textContent = sec.items.length + ' поз.';
                rightWrap.appendChild(cnt);

                if (sec.isKit && sec.items.length > 0) {
                    const kitBtn = document.createElement('button');
                    kitBtn.type = 'button';
                    const syncKitLabel = () => {
                        const allAdded = sec.items.every((it) => (Number(state.selected[it.sku]) || 0) > 0);
                        kitBtn.className = 'hc-kit-btn' + (allAdded ? ' is-added' : '');
                        kitBtn.textContent = allAdded ? '✓ В комплекте' : '+ Весь комплект';
                        kitBtn.title = allAdded ? 'Убрать весь комплект из списка' : 'Добавить весь комплект целиком в список';
                    };
                    syncKitLabel();
                    kitBtn.addEventListener('click', () => {
                        const allAdded = sec.items.every((it) => (Number(state.selected[it.sku]) || 0) > 0);
                        if (allAdded) {
                            sec.items.forEach((it) => {
                                delete state.selected[it.sku];
                            });
                        } else {
                            sec.items.forEach((it) => {
                                if (!((Number(state.selected[it.sku]) || 0) > 0)) {
                                    state.selected[it.sku] = it.defaultQty || 1;
                                }
                            });
                            showToast('Комплект добавлен в список (' + sec.items.length + ' поз.)');
                        }
                        persistSelection();
                        sec.items.forEach((it) => updateCardSelectionState(it.sku));
                        renderDock();
                        syncKitLabel();
                    });
                    rightWrap.appendChild(kitBtn);
                }

                head.appendChild(h2);
                head.appendChild(rightWrap);
                sectionEl.appendChild(head);

                const grid = document.createElement('div');
                grid.className = 'hc-grid';
                sec.items.forEach((item) => {
                    grid.appendChild(createCardElement(item));
                });

                sectionEl.appendChild(grid);
                frag.appendChild(sectionEl);
            });

            dom.main.appendChild(frag);
            renderDock();
        }

        function adjustSelection(sku, deltaOrAction) {
            const item = state.catalog.itemsBySku[sku];
            if (!item) return;
            const current = Number(state.selected[sku]) || 0;
            let next = current;

            if (deltaOrAction === 'add') {
                next = item.defaultQty || 1;
            } else if (deltaOrAction === 'inc') {
                next = Core.roundQty(current + item.step, item.isWeight);
            } else if (deltaOrAction === 'dec') {
                next = Core.roundQty(current - item.step, item.isWeight);
            } else if (deltaOrAction === 'remove') {
                next = 0;
            }

            if (next > 0) {
                state.selected[sku] = next;
            } else {
                delete state.selected[sku];
            }

            persistSelection();
            updateCardSelectionState(sku);
            renderDock();
            if (!dom.listModal.hidden) {
                renderListModalBody();
            }
        }

        function clearSelection() {
            const skus = Object.keys(state.selected);
            if (skus.length === 0) return;
            state.selected = Object.create(null);
            persistSelection();
            skus.forEach((sku) => updateCardSelectionState(sku));
            renderDock();
            if (!dom.listModal.hidden) {
                renderListModalBody();
            }
            showToast('Список очищен');
        }

        function handleCopySku(sku, btnEl) {
            copyTextToClipboard(sku).then((ok) => {
                if (!ok) {
                    showToast('Не удалось скопировать артикул', true);
                    return;
                }
                if (btnEl) {
                    btnEl.classList.add('is-copied');
                    setTimeout(() => btnEl.classList.remove('is-copied'), 900);
                }
                showToast('Артикул ' + sku + ' скопирован');
            });
        }

        function handleCopySelection(mode) {
            const text = Core.buildClipboardText(state.selected, state.catalog.itemsBySku, mode);
            if (!text) return;
            copyTextToClipboard(text).then((ok) => {
                if (!ok) {
                    showToast('Не удалось скопировать список', true);
                    return;
                }
                const count = text.split('\n').length;
                showToast(mode === 'sku'
                    ? 'Скопированы артикулы (' + count + ' шт.)'
                    : 'Скопирован список: артикул + кол-во (' + count + ' поз.)');
            });
        }

        function openLightbox(sku) {
            const item = state.catalog.itemsBySku[sku];
            if (!item || !item.imageUrl) return;
            state.lightboxSku = sku;
            dom.lightboxSub.textContent = item.catTitle + ' · ' + item.sub;
            dom.lightboxTitle.textContent = item.name;
            dom.lightboxImg.src = item.imageUrl;
            dom.lightboxImg.alt = item.name;
            dom.lightboxNote.textContent = item.note || 'Позиция из справочника проектных товаров';
            dom.lightboxNote.hidden = !item.note;
            dom.lightboxSkuBtn.textContent = 'Арт. ' + item.sku;
            syncLightboxFavBtn();
            const extUrl = buildExtProductUrl(item.sku);
            if (extUrl) {
                dom.lightboxExtLink.href = extUrl;
                dom.lightboxExtLink.hidden = false;
            } else {
                dom.lightboxExtLink.hidden = true;
            }
            dom.lightboxModal.hidden = false;
        }

        function closeLightbox() {
            dom.lightboxModal.hidden = true;
            state.lightboxSku = '';
        }

        function openListModal() {
            renderListModalBody();
            dom.listModal.hidden = false;
        }

        function closeListModal() {
            dom.listModal.hidden = true;
        }

        function setSetupStatus(message, variant) {
            dom.setupStatus.textContent = Core.cleanText(message);
            dom.setupStatus.hidden = !message;
            dom.setupStatus.classList.remove('is-ok', 'is-err');
            if (variant === 'ok') dom.setupStatus.classList.add('is-ok');
            if (variant === 'err') dom.setupStatus.classList.add('is-err');
        }

        async function refreshSetupSnippets(rawUrl) {
            const seq = ++state.setupEncryptSeq;
            const csvUrl = Core.normalizeSheetCsvUrl(rawUrl, { allowAnyHttps: false });
            if (!csvUrl) {
                dom.setupResult.hidden = true;
                return null;
            }
            let encToken = '';
            try {
                encToken = await Core.encryptString(
                    csvUrl,
                    state.accessKey,
                    root.crypto.subtle,
                    (arr) => root.crypto.getRandomValues(arr)
                );
            } catch (err) {
                encToken = '';
            }
            if (seq !== state.setupEncryptSeq) return null;
            const out = Core.buildSetupOutputs(
                csvUrl,
                root.location ? root.location.href : '',
                encToken,
                state.accessKey
            );
            if (!out) {
                dom.setupResult.hidden = true;
                return null;
            }
            dom.setupConfigLine.textContent = out.configSnippet;
            dom.setupDirectLink.textContent = out.directUrl;
            dom.setupResult.hidden = false;
            return {
                csvUrl: out.csvUrl,
                configSnippet: out.configSnippet,
                directUrl: out.directUrl,
                shortDirectUrl: out.shortDirectUrl,
                encToken
            };
        }

        function openSetupModal() {
            if (!dom.setupUrlInput.value && effectiveCsvUrl) {
                dom.setupUrlInput.value = effectiveCsvUrl;
            }
            if (dom.setupUrlInput.value) {
                refreshSetupSnippets(dom.setupUrlInput.value);
            } else {
                dom.setupResult.hidden = true;
            }
            dom.setupApplyBtn.disabled = !state.verifiedSetup;
            dom.setupModal.hidden = false;
        }

        function closeSetupModal() {
            dom.setupModal.hidden = true;
        }

        async function testSetupSheet() {
            const rawInput = dom.setupUrlInput.value || '';
            const out = await refreshSetupSnippets(rawInput);
            if (!out) {
                state.verifiedSetup = null;
                dom.setupApplyBtn.disabled = true;
                setSetupStatus('Вставь корректную https-ссылку на Google Таблицу (docs.google.com/spreadsheets/...).', 'err');
                return;
            }

            dom.setupUrlInput.value = out.csvUrl;
            dom.setupTestBtn.disabled = true;
            dom.setupApplyBtn.disabled = true;
            setSetupStatus('Проверяем доступ и читаем строки таблицы...', '');

            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;
            const fetchUrl = out.csvUrl + (out.csvUrl.indexOf('?') === -1 ? '?' : '&') + '_ts=' + Date.now();

            fetch(fetchUrl, {
                method: 'GET',
                cache: 'no-store',
                signal: controller ? controller.signal : undefined
            })
                .then((res) => {
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    return res.text();
                })
                .then((csvText) => {
                    const parsed = Core.rowsToCatalog(Core.parseCsv(csvText), manifest);
                    if (parsed.items.length === 0) {
                        throw new Error('Не найдено ни одной строки с 8-значным артикулом и названием');
                    }
                    state.verifiedSetup = {
                        csvUrl: out.csvUrl,
                        encToken: out.encToken || '',
                        csvText,
                        count: parsed.items.length,
                        cats: parsed.categories.length
                    };
                    dom.setupApplyBtn.disabled = false;
                    setSetupStatus(
                        'Готово! Прочитано товаров: ' + parsed.items.length + ', разделов: ' + parsed.categories.length + '.',
                        'ok'
                    );
                })
                .catch((err) => {
                    state.verifiedSetup = null;
                    dom.setupApplyBtn.disabled = true;
                    const reason = err && err.message ? err.message : 'ошибка доступа';
                    setSetupStatus(
                        'Не удалось прочитать таблицу (' + reason + '). Проверь, что таблица опубликована: Файл -> Поделиться -> Опубликовать в интернете -> CSV.',
                        'err'
                    );
                })
                .finally(() => {
                    if (timeoutId) clearTimeout(timeoutId);
                    dom.setupTestBtn.disabled = false;
                });
        }

        function handleDelegatedClick(event) {
            const targetBtn = event.target.closest('button[data-action]');
            if (!targetBtn) return;
            const action = targetBtn.getAttribute('data-action');
            const sku = targetBtn.getAttribute('data-sku');
            if (!sku) return;

            if (action === 'add' || action === 'inc' || action === 'dec' || action === 'remove') {
                adjustSelection(sku, action);
            } else if (action === 'copy-sku') {
                handleCopySku(sku, targetBtn);
            } else if (action === 'lightbox') {
                openLightbox(sku);
            } else if (action === 'toggle-fav') {
                toggleFavorite(sku);
            }
        }

        // Применяем CSV-данные из сети или кэша
        function applyCsvText(csvText, sourceLabel) {
            const rows = Core.parseCsv(csvText);
            const nextCatalog = Core.rowsToCatalog(rows, manifest);
            if (nextCatalog.items.length === 0) {
                return false;
            }
            state.catalog = nextCatalog;
            if (state.activeCategory !== 'all' && state.activeCategory !== Core.FAVORITES_CAT_ID && !nextCatalog.categories.some((c) => c.id === state.activeCategory)) {
                state.activeCategory = 'all';
                state.activeSubgroup = 'all';
            }
            renderCatalog();
            setSourceBadge(sourceLabel, 'live');
            return true;
        }

        function loadRemoteSheet(force) {
            if (!effectiveCsvUrl) {
                setSourceBadge('Встроенная база (' + state.catalog.items.length + ')', 'base');
                if (force) {
                    showToast('Ссылка на Google Таблицу пока не подключена в config.js', true);
                }
                return;
            }

            const ttlMs = Math.max(1, Number(cfg.CACHE_TTL_MINUTES) || 5) * 60 * 1000;
            let cached = null;
            try {
                const rawCache = safeStorageGet(root.localStorage, CSV_CACHE_STORAGE_KEY);
                if (rawCache) cached = JSON.parse(rawCache);
            } catch (err) {
                cached = null;
            }

            const cacheMatchesUrl = cached && cached.url === effectiveCsvUrl && typeof cached.csvText === 'string';
            const cacheFresh = cacheMatchesUrl && (Date.now() - Number(cached.fetchedAt || 0) < ttlMs);

            if (!force && cacheMatchesUrl) {
                applyCsvText(
                    cached.csvText,
                    'Google Таблица · ' + formatClockTime(cached.fetchedAt)
                );
                if (cacheFresh) return;
            }

            dom.refreshBtn.classList.add('is-spinning');
            dom.refreshBtn.disabled = true;

            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;
            const fetchUrl = effectiveCsvUrl + (effectiveCsvUrl.indexOf('?') === -1 ? '?' : '&') + '_ts=' + Date.now();

            fetch(fetchUrl, {
                method: 'GET',
                cache: 'no-store',
                signal: controller ? controller.signal : undefined
            })
                .then((res) => {
                    if (!res.ok) throw new Error('HTTP ' + res.status);
                    return res.text();
                })
                .then((csvText) => {
                    const now = Date.now();
                    const label = 'Google Таблица · ' + formatClockTime(now);
                    if (!applyCsvText(csvText, label)) {
                        throw new Error('В таблице не найдены корректные строки с 8-значными артикулами');
                    }
                    safeStorageSet(root.localStorage, CSV_CACHE_STORAGE_KEY, JSON.stringify({
                        url: effectiveCsvUrl,
                        fetchedAt: now,
                        csvText
                    }));
                    if (force) {
                        showToast('Каталог обновлён (' + state.catalog.items.length + ' поз.)');
                    }
                })
                .catch((err) => {
                    if (cacheMatchesUrl) {
                        setSourceBadge('Кэш таблицы · ' + formatClockTime(cached.fetchedAt), 'warn');
                    } else {
                        setSourceBadge('Резервная база', 'warn');
                    }
                    if (force) {
                        showToast('Не удалось загрузить таблицу: ' + (err && err.message ? err.message : 'ошибка сети'), true);
                    }
                })
                .finally(() => {
                    if (timeoutId) clearTimeout(timeoutId);
                    dom.refreshBtn.classList.remove('is-spinning');
                    dom.refreshBtn.disabled = false;
                });
        }

        // Слушатели событий
        dom.themeBtn.addEventListener('click', () => {
            const curr = document.documentElement.getAttribute('data-theme');
            applyTheme(curr === 'dark' ? 'light' : 'dark');
        });

        dom.refreshBtn.addEventListener('click', () => loadRemoteSheet(true));

        dom.searchInput.addEventListener('input', () => {
            if (state.searchTimer) clearTimeout(state.searchTimer);
            state.searchTimer = setTimeout(() => {
                state.query = dom.searchInput.value || '';
                renderCatalog();
            }, 90);
        });

        dom.searchClear.addEventListener('click', () => {
            state.query = '';
            dom.searchInput.value = '';
            renderCatalog();
            dom.searchInput.focus();
        });

        if (dom.searchScopeBtn) {
            dom.searchScopeBtn.addEventListener('click', () => {
                if (state.activeCategory === 'all') {
                    showToast('Сначала выбери нужный раздел или Избранное');
                    return;
                }
                state.searchInScope = !state.searchInScope;
                renderCatalog();
                dom.searchInput.focus();
            });
        }

        dom.catTabs.addEventListener('click', (event) => {
            const btn = event.target.closest('button[data-cat]');
            if (!btn) return;
            state.activeCategory = btn.getAttribute('data-cat') || 'all';
            state.activeSubgroup = 'all';
            if (state.query && (!state.searchInScope || state.activeCategory === 'all')) {
                state.query = '';
                dom.searchInput.value = '';
            }
            renderCatalog();
        });

        dom.subChips.addEventListener('click', (event) => {
            const btn = event.target.closest('button[data-sub]');
            if (!btn) return;
            state.activeSubgroup = btn.getAttribute('data-sub') || 'all';
            renderCatalog();
        });

        dom.main.addEventListener('click', handleDelegatedClick);
        dom.listBody.addEventListener('click', handleDelegatedClick);

        dom.openListBtn.addEventListener('click', openListModal);
        dom.listCloseBtn.addEventListener('click', closeListModal);
        dom.listModal.addEventListener('click', (event) => {
            if (event.target === dom.listModal) closeListModal();
        });

        dom.copyTabBtn.addEventListener('click', () => handleCopySelection('tab'));
        dom.copySkuBtn.addEventListener('click', () => handleCopySelection('sku'));
        dom.clearListBtn.addEventListener('click', clearSelection);
        dom.modalCopyTabBtn.addEventListener('click', () => handleCopySelection('tab'));
        dom.modalCopySkuBtn.addEventListener('click', () => handleCopySelection('sku'));
        dom.modalClearBtn.addEventListener('click', clearSelection);

        dom.lightboxCloseBtn.addEventListener('click', closeLightbox);
        dom.lightboxModal.addEventListener('click', (event) => {
            if (event.target === dom.lightboxModal) closeLightbox();
        });
        dom.lightboxSkuBtn.addEventListener('click', () => {
            if (state.lightboxSku) handleCopySku(state.lightboxSku, dom.lightboxSkuBtn);
        });
        dom.lightboxAddBtn.addEventListener('click', () => {
            if (!state.lightboxSku) return;
            adjustSelection(state.lightboxSku, 'add');
            showToast('Позиция ' + state.lightboxSku + ' добавлена в список');
        });
        if (dom.lightboxFavBtn) {
            dom.lightboxFavBtn.addEventListener('click', () => {
                if (state.lightboxSku) toggleFavorite(state.lightboxSku);
            });
        }

        root.addEventListener('storage', (event) => {
            if (!event || event.key !== FAVORITES_STORAGE_KEY) return;
            state.favorites = new Set(normalizeFavoriteSkus(event.newValue));
            renderCatalog();
            syncLightboxFavBtn();
        });

        dom.setupCloseBtn.addEventListener('click', closeSetupModal);
        dom.setupModal.addEventListener('click', (event) => {
            if (event.target === dom.setupModal) closeSetupModal();
        });
        dom.setupUrlInput.addEventListener('input', () => {
            state.verifiedSetup = null;
            dom.setupApplyBtn.disabled = true;
            setSetupStatus('', '');
            refreshSetupSnippets(dom.setupUrlInput.value || '');
        });
        dom.setupTestBtn.addEventListener('click', testSetupSheet);
        dom.setupCopyConfigBtn.addEventListener('click', () => {
            const text = dom.setupConfigLine.textContent || '';
            copyTextToClipboard(text).then((ok) => {
                showToast(ok ? 'Строчка для config.js скопирована' : 'Не удалось скопировать', !ok);
            });
        });
        dom.setupCopyLinkBtn.addEventListener('click', () => {
            const text = dom.setupDirectLink.textContent || '';
            copyTextToClipboard(text).then((ok) => {
                showToast(ok ? 'Готовая ссылка для кнопки скопирована' : 'Не удалось скопировать', !ok);
            });
        });
        dom.setupApplyBtn.addEventListener('click', () => {
            if (!state.verifiedSetup) return;
            const now = Date.now();
            const label = 'Google Таблица · ' + formatClockTime(now);
            if (applyCsvText(state.verifiedSetup.csvText, label)) {
                effectiveCsvUrl = state.verifiedSetup.csvUrl;
                if (state.verifiedSetup.encToken) {
                    safeStorageSet(root.localStorage, ECSV_STORAGE_KEY, state.verifiedSetup.encToken);
                }
                safeStorageSet(root.localStorage, CSV_CACHE_STORAGE_KEY, JSON.stringify({
                    url: effectiveCsvUrl,
                    fetchedAt: now,
                    csvText: state.verifiedSetup.csvText
                }));
                closeSetupModal();
                showToast('Таблица применена (' + state.verifiedSetup.count + ' поз.)');
            }
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                const tag = event.target && event.target.tagName ? event.target.tagName.toUpperCase() : '';
                if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
                    event.preventDefault();
                    dom.searchInput.focus();
                    dom.searchInput.select();
                }
            } else if (event.key === 'Escape') {
                if (!dom.setupModal.hidden) {
                    closeSetupModal();
                } else if (!dom.lightboxModal.hidden) {
                    closeLightbox();
                } else if (!dom.listModal.hidden) {
                    closeListModal();
                } else if (state.query) {
                    state.query = '';
                    dom.searchInput.value = '';
                    renderCatalog();
                }
            }
        });

        // Мгновенный первичный рендер из встроенной базы, затем фоновая проверка Google Таблицы
        renderCatalog();
        loadRemoteSheet(false);
        if (setupParam === '1' || setupParam === 'true') {
            openSetupModal();
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initApp);
    } else {
        initApp();
    }
})(typeof self !== 'undefined' ? self : this);
