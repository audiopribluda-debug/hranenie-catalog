// =============================================================================
// Логика клиентского каталога (app.js)
// =============================================================================
// Расшифровывает встроенную базу, подгружает обновления из Google Таблицы,
// умеет искать с учётом раскладки и опечаток, а при установленном ЛеФлоу
// подтягивает живые остатки, цены, доп. фото и создание корзины в Магпортале.
// Вся сборка DOM выполнена через createElement и createElementNS.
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
        'наполнение 3р': { id: 'lion_3p_fill', shortTitle: 'Наполн. 3P' },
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

    const HIDE_VALUES = new Set(['да', '1', 'true', 'скрыть', 'скрыто', 'hidden', 'архив', 'выведен', 'x', '+']);
    const INACTIVE_STATUS_VALUES = new Set(['нет', '0', 'false', 'скрыть', 'скрыто', 'архив', 'выведен', 'hidden', 'неактивен']);
    const FAVORITES_CAT_ID = '__favorites__';

    const SORT_SECTION_TITLES = Object.freeze({
        stock_desc: 'Сортировка: сначала больше остаток',
        price_asc: 'Сортировка: сначала дешевле',
        price_desc: 'Сортировка: сначала дороже',
        name_asc: 'Сортировка: по названию (А-Я)'
    });

    const EN_TO_RU_LAYOUT = Object.freeze({
        q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з', '[': 'х', ']': 'ъ',
        a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л', l: 'д', ';': 'ж', "'": 'э',
        z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь', ',': 'б', '.': 'ю'
    });

    const RU_TO_EN_LAYOUT = Object.freeze({
        й: 'q', ц: 'w', у: 'e', к: 'r', е: 't', ё: 't', н: 'y', г: 'u', ш: 'i', щ: 'o', з: 'p', х: '[', ъ: ']',
        ф: 'a', ы: 's', в: 'd', а: 'f', п: 'g', р: 'h', о: 'j', л: 'k', д: 'l', ж: ';', э: "'",
        я: 'z', ч: 'x', с: 'c', м: 'v', и: 'b', т: 'n', ь: 'm', б: ',', ю: '.'
    });

    function cleanText(value) {
        if (value === null || value === undefined) return '';
        return String(value)
            .replace(/\u2014/g, ' - ')
            .replace(/[\r\n]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeSearchText(str) {
        const raw = String(str || '');
        const nfc = typeof raw.normalize === 'function' ? raw.normalize('NFC') : raw;
        return nfc
            .toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/(\d),(\d)/g, '$1.$2')
            .replace(/(\d)\s*[xх×]\s*(?=\d)/g, '$1x')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function extractSearchWords(normStr) {
        const out = [];
        const seen = new Set();
        const addWord = (w) => {
            const clean = String(w || '').replace(/^[.:-]+|[.:-]+$/g, '');
            if (!clean || clean.length < 2 || seen.has(clean)) return;
            seen.add(clean);
            out.push(clean);
        };
        String(normStr || '').split(/[\s,;()[\]/"'«»!?|]+/).forEach((part) => {
            const w = part.trim();
            if (!w || w.length < 2) return;
            addWord(w);
            if (w.includes('-')) {
                w.split('-').forEach((sub) => addWord(sub.trim()));
            }
        });
        return out;
    }

    function flipKeyboardLayout(str) {
        const low = String(str || '').toLowerCase();
        if (!low) return '';
        const hasCyr = /[а-яё]/i.test(low);
        const hasLat = /[a-z]/i.test(low);
        if (!hasCyr && !hasLat) return low;
        const map = (hasCyr && !hasLat) ? RU_TO_EN_LAYOUT : EN_TO_RU_LAYOUT;
        let out = '';
        for (let i = 0; i < low.length; i += 1) {
            const ch = low[i];
            out += Object.prototype.hasOwnProperty.call(map, ch) ? map[ch] : ch;
        }
        return out.replace(/ё/g, 'е');
    }

    function popcount32(x) {
        let v = x | 0;
        v = v - ((v >>> 1) & 0x55555555);
        v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
    }

    function computeWordMask(word) {
        const str = String(word || '');
        let cyr = 0;
        let lat = 0;
        let cyrCnt = 0;
        let latCnt = 0;
        for (let i = 0; i < str.length; i += 1) {
            const c = str.charCodeAt(i);
            if (c >= 1072 && c <= 1103) {
                cyr |= (1 << (c - 1072));
                cyrCnt += 1;
            } else if (c >= 97 && c <= 122) {
                lat |= (1 << (c - 97));
                latCnt += 1;
            }
        }
        return { cyr, lat, cyrCnt, latCnt };
    }

    function buildWordMasks(words) {
        const len = Array.isArray(words) ? words.length : 0;
        const cyr = typeof Int32Array === 'function' ? new Int32Array(len) : new Array(len);
        const lat = typeof Int32Array === 'function' ? new Int32Array(len) : new Array(len);
        for (let i = 0; i < len; i += 1) {
            const sig = computeWordMask(words[i]);
            cyr[i] = sig.cyr;
            lat[i] = sig.lat;
        }
        return { cyr, lat };
    }

    let _dlPrev2 = typeof Int32Array === 'function' ? new Int32Array(64) : new Array(64);
    let _dlPrev = typeof Int32Array === 'function' ? new Int32Array(64) : new Array(64);
    let _dlCur = typeof Int32Array === 'function' ? new Int32Array(64) : new Array(64);

    function damerauLevenshteinMax(a, b, maxDist) {
        const lenA = a.length;
        const lenB = b.length;
        if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
        if (a === b) return 0;
        if (!lenA) return lenB <= maxDist ? lenB : maxDist + 1;
        if (!lenB) return lenA <= maxDist ? lenA : maxDist + 1;

        if (lenB + 1 > _dlPrev.length) {
            const cap = lenB + 16;
            _dlPrev2 = typeof Int32Array === 'function' ? new Int32Array(cap) : new Array(cap);
            _dlPrev = typeof Int32Array === 'function' ? new Int32Array(cap) : new Array(cap);
            _dlCur = typeof Int32Array === 'function' ? new Int32Array(cap) : new Array(cap);
        }

        const prev2 = _dlPrev2;
        const prev = _dlPrev;
        const cur = _dlCur;
        for (let j = 0; j <= lenB; j += 1) prev[j] = j;

        let p2 = prev2;
        let p1 = prev;
        let c0 = cur;

        for (let i = 1; i <= lenA; i += 1) {
            c0[0] = i;
            let rowMin = i;
            const ca = a.charCodeAt(i - 1);
            const caPrev = i > 1 ? a.charCodeAt(i - 2) : 0;
            for (let j = 1; j <= lenB; j += 1) {
                const cb = b.charCodeAt(j - 1);
                const cost = ca === cb ? 0 : 1;
                let best = p1[j] + 1;
                const ins = c0[j - 1] + 1;
                if (ins < best) best = ins;
                const sub = p1[j - 1] + cost;
                if (sub < best) best = sub;
                if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && caPrev === cb) {
                    const trans = p2[j - 2] + cost;
                    if (trans < best) best = trans;
                }
                c0[j] = best;
                if (best < rowMin) rowMin = best;
            }
            if (rowMin > maxDist + 1 && i < lenA) {
                return maxDist + 1;
            }
            const tmp = p2;
            p2 = p1;
            p1 = c0;
            c0 = tmp;
        }
        return p1[lenB] <= maxDist ? p1[lenB] : maxDist + 1;
    }

    function wordMatchesTokenFuzzy(token, word, allowPrefix, tkSig, wCyr, wLat) {
        const tkLen = token.length;
        const wLen = word.length;
        if (tkLen < 4 || wLen < 2 || /\d/.test(token) || /\d/.test(word)) return 0;
        const maxDist = tkLen >= 6 ? 2 : 1;
        if (wLen < tkLen - maxDist) return 0;

        const sig = tkSig || computeWordMask(token);
        let wordCyr = (wCyr !== undefined && wCyr !== null) ? wCyr : null;
        let wordLat = (wLat !== undefined && wLat !== null) ? wLat : null;
        if (wordCyr === null || wordLat === null) {
            const wSig = computeWordMask(word);
            wordCyr = wSig.cyr;
            wordLat = wSig.lat;
        }
        if ((sig.cyrCnt > maxDist && wordCyr === 0) || (sig.latCnt > maxDist && wordLat === 0)) return 0;
        const missing = popcount32(sig.cyr & ~wordCyr) + popcount32(sig.lat & ~wordLat);
        if (missing > maxDist) return 0;

        if (Math.abs(wLen - tkLen) <= maxDist) {
            const effMax = (wLen >= 5 || maxDist === 1) ? maxDist : 1;
            if (missing <= effMax) {
                const dFull = damerauLevenshteinMax(token, word, effMax);
                if (dFull <= effMax) return dFull;
            }
        }
        if (allowPrefix && wLen > tkLen) {
            const prefMax = tkLen >= 7 ? 2 : 1;
            if (missing <= prefMax) {
                const dSame = damerauLevenshteinMax(token, word.slice(0, tkLen), prefMax);
                if (dSame === 1) return 1;
                const dPlus = damerauLevenshteinMax(token, word.slice(0, tkLen + 1), prefMax);
                const bestPref = Math.min(dSame, dPlus);
                if (bestPref <= prefMax) return bestPref;
            }
        }
        return 0;
    }

    function scoreTokenAgainstTarget(token, normBlob, words, wordMasks, nameNorm, nameWords, nameWordMasks, sku, placeNorm, allowFuzzy, tokenSig) {
        if (!token) return 0;
        if (/^\d+$/.test(token) || token.length <= 2) {
            if (sku === token) return 1000;
            if (sku && sku.startsWith(token)) return 800;
            if (nameNorm && nameNorm.includes(token)) return 550;
            if (placeNorm && placeNorm.includes(token)) return 420;
            if (normBlob && normBlob.includes(token)) return 320;
            return 0;
        }
        if (nameNorm && nameNorm.includes(token)) {
            const pos = nameNorm.indexOf(token);
            if (pos === 0 || /[\s(,/-]/.test(nameNorm[pos - 1])) return 650;
            return 550;
        }
        if (placeNorm && placeNorm.includes(token)) return 430;
        if (normBlob && normBlob.includes(token)) return 330;

        if (!allowFuzzy || /\d/.test(token) || token.length < 4) return 0;

        const sig = tokenSig || computeWordMask(token);
        let bestNameDist = 0;
        if (Array.isArray(nameWords)) {
            const nmCyr = nameWordMasks ? nameWordMasks.cyr : null;
            const nmLat = nameWordMasks ? nameWordMasks.lat : null;
            for (let i = 0; i < nameWords.length; i += 1) {
                const d = wordMatchesTokenFuzzy(token, nameWords[i], true, sig, nmCyr ? nmCyr[i] : null, nmLat ? nmLat[i] : null);
                if (d > 0 && (bestNameDist === 0 || d < bestNameDist)) {
                    bestNameDist = d;
                    if (bestNameDist === 1) break;
                }
            }
        }
        if (bestNameDist === 1) return 290;
        if (bestNameDist === 2) return 190;

        let bestDist = 0;
        const wCyr = wordMasks ? wordMasks.cyr : null;
        const wLat = wordMasks ? wordMasks.lat : null;
        for (let i = 0; i < words.length; i += 1) {
            const d = wordMatchesTokenFuzzy(token, words[i], true, sig, wCyr ? wCyr[i] : null, wLat ? wLat[i] : null);
            if (d > 0 && (bestDist === 0 || d < bestDist)) {
                bestDist = d;
                if (bestDist === 1) break;
            }
        }
        if (bestDist === 1) return 200;
        if (bestDist === 2) return 120;
        return 0;
    }

    function buildHighlightIndexMap(src) {
        const chars1 = [];
        const s1 = [];
        const e1 = [];
        for (let i = 0; i < src.length;) {
            const ch = src[i];
            if (ch >= '\uD800' && ch <= '\uDBFF' && i + 1 < src.length && src[i + 1] >= '\uDC00' && src[i + 1] <= '\uDFFF') {
                chars1.push(src.slice(i, i + 2));
                s1.push(i);
                e1.push(i + 2);
                i += 2;
                continue;
            }
            let end = i + 1;
            while (end < src.length && /[\u0300-\u036f]/.test(src[end])) end += 1;
            const cluster = src.slice(i, end);
            const nfcCluster = typeof cluster.normalize === 'function' ? cluster.normalize('NFC') : cluster;
            const low = nfcCluster.toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/ё/g, 'е');
            if (low) {
                for (let k = 0; k < low.length; k += 1) {
                    chars1.push(low[k]);
                    s1.push(i);
                    e1.push(end);
                }
            }
            i = end;
        }

        let norm = '';
        const mapStart = [];
        const mapEnd = [];
        for (let i = 0; i < chars1.length; i += 1) {
            const c = chars1[i];
            const prevOut = norm ? norm[norm.length - 1] : '';
            if (c === ',' && prevOut >= '0' && prevOut <= '9' && i + 1 < chars1.length && chars1[i + 1] >= '0' && chars1[i + 1] <= '9') {
                norm += '.';
                mapStart.push(s1[i]);
                mapEnd.push(e1[i]);
                continue;
            }
            if (/\s/.test(c) && prevOut >= '0' && prevOut <= '9') {
                let look = i + 1;
                while (look < chars1.length && /\s/.test(chars1[look])) look += 1;
                if (look < chars1.length && (chars1[look] === 'x' || chars1[look] === 'х' || chars1[look] === '×')) {
                    let afterOp = look + 1;
                    while (afterOp < chars1.length && /\s/.test(chars1[afterOp])) afterOp += 1;
                    if (afterOp < chars1.length && chars1[afterOp] >= '0' && chars1[afterOp] <= '9') {
                        norm += 'x';
                        mapStart.push(s1[i]);
                        mapEnd.push(e1[afterOp - 1]);
                        i = afterOp - 1;
                        continue;
                    }
                }
            }
            if ((c === 'х' || c === '×') && prevOut >= '0' && prevOut <= '9') {
                let afterOp = i + 1;
                while (afterOp < chars1.length && /\s/.test(chars1[afterOp])) afterOp += 1;
                if (afterOp < chars1.length && chars1[afterOp] >= '0' && chars1[afterOp] <= '9') {
                    norm += 'x';
                    mapStart.push(s1[i]);
                    mapEnd.push(e1[afterOp - 1]);
                    i = afterOp - 1;
                    continue;
                }
            }
            norm += c;
            mapStart.push(s1[i]);
            mapEnd.push(e1[i]);
        }
        return { norm, mapStart, mapEnd };
    }

    function findHighlightRanges(rawText, queryTokens) {
        const src = String(rawText || '');
        const rawList = Array.isArray(queryTokens) ? queryTokens.filter(Boolean) : [];
        if (!src || rawList.length === 0) return [];
        const { norm, mapStart, mapEnd } = buildHighlightIndexMap(src);
        if (!norm) return [];
        const ranges = [];
        const seenTk = new Set();

        const pushMapped = (ns, ne) => {
            if (ns < 0 || ne <= ns || ne > mapEnd.length) return;
            const os = Math.max(0, Math.min(src.length, mapStart[ns]));
            const oe = Math.max(0, Math.min(src.length, mapEnd[ne - 1]));
            if (oe > os) ranges.push([os, oe]);
        };

        for (let i = 0; i < rawList.length && seenTk.size < 10; i += 1) {
            const tk = normalizeSearchText(rawList[i]);
            if (!tk || seenTk.has(tk)) continue;
            seenTk.add(tk);
            let matchedExact = false;
            let from = 0;
            while (from < norm.length) {
                const idx = norm.indexOf(tk, from);
                if (idx === -1) break;
                pushMapped(idx, idx + tk.length);
                matchedExact = true;
                from = idx + tk.length;
            }
            if (!matchedExact && tk.length >= 4 && !/\d/.test(tk)) {
                const wordRe = /[a-zа-я0-9]+/gi;
                let m;
                while ((m = wordRe.exec(norm)) !== null) {
                    const w = m[0];
                    if (wordMatchesTokenFuzzy(tk, w, true) > 0) {
                        pushMapped(m.index, m.index + w.length);
                    }
                }
            }
        }

        if (ranges.length <= 1) return ranges;
        ranges.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
        const merged = [ranges[0].slice()];
        for (let i = 1; i < ranges.length; i += 1) {
            const cur = ranges[i];
            const prev = merged[merged.length - 1];
            if (cur[0] <= prev[1]) {
                if (cur[1] > prev[1]) prev[1] = cur[1];
            } else {
                merged.push(cur.slice());
            }
        }
        return merged;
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

        if (parsed.pathname.indexOf('/gviz/tq') !== -1 || parsed.pathname.indexOf('/export') !== -1) {
            return parsed.toString();
        }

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
            } else if (ch === '"' && field === '') {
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
            } else if (map.sub === -1 && /^(подгрупп|подраздел|групп|комплект|subgroup)/.test(h)) {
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
        return HIDE_VALUES.has(val);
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

    function evaluateStockEntry(item, entry) {
        if (!entry || typeof entry !== 'object') {
            return {
                known: false,
                unavailable: false,
                inStock: false,
                isZeroStock: false,
                storeQty: 0,
                tzQty: null,
                whQty: 0,
                dsQty: 0,
                totalAvail: 0,
                dsOnly: false,
                livePrice: 0,
                liveName: item ? item.name : '',
                imageUrl: ''
            };
        }
        const unavailable = Boolean(entry.unavailable);
        const hasTz = entry.tz !== null && entry.tz !== undefined && Number.isFinite(Number(entry.tz));
        const hasWh = entry.wh !== null && entry.wh !== undefined && Number.isFinite(Number(entry.wh));
        const hasDs = entry.ds !== null && entry.ds !== undefined && Number.isFinite(Number(entry.ds));
        const hasStock = entry.stock !== null && entry.stock !== undefined && Number.isFinite(Number(entry.stock));

        const tzQty = hasTz ? Math.max(0, Number(entry.tz)) : null;
        const whQty = hasWh ? Math.max(0, Number(entry.wh)) : 0;
        const dsQty = hasDs ? Math.max(0, Number(entry.ds)) : 0;
        const storeQty = (hasTz || hasWh)
            ? (Math.max(0, tzQty || 0) + whQty)
            : (hasStock ? Math.max(0, Number(entry.stock)) : 0);
        const totalAvail = storeQty + dsQty;
        const known = Boolean(unavailable || hasStock || hasTz || hasWh || hasDs);
        const inStock = Boolean(known && !unavailable && totalAvail > 0);
        const isZeroStock = Boolean(known && !inStock);
        const dsOnly = Boolean(inStock && storeQty <= 0 && dsQty > 0);
        const livePrice = Number(entry.price ?? entry.currentPrice) > 0 ? Number(entry.price ?? entry.currentPrice) : 0;
        const liveName = String(entry.title || entry.name || '').trim() || (item ? item.name : '');
        const imageUrl = sanitizeImageUrl(entry.imageUrl || entry.mediaMainPhoto || '');

        return {
            known,
            unavailable,
            inStock,
            isZeroStock,
            storeQty,
            tzQty,
            whQty,
            dsQty,
            totalAvail,
            dsOnly,
            livePrice,
            liveName,
            imageUrl
        };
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
            const rawDef = Number(it.defaultQty);
            const defaultQty = (Number.isFinite(rawDef) && rawDef > 0 && !(isWeight && step > 0 && step < 1 && rawDef === 1))
                ? rawDef
                : (isWeight && step > 0 && step < 1 ? step : 1);

            const note = cleanText(it.note);
            const tags = cleanText(it.tags);
            const rawSrvList = Array.isArray(it.services)
                ? it.services
                : (typeof it.services === 'string' && it.services.trim() ? it.services.split(/\s*\|\s*/) : []);
            const services = rawSrvList.map((s) => cleanText(s)).filter(Boolean);
            const explicitImg = sanitizeImageUrl(it.imageUrl);
            const fallbackImg = sanitizeImageUrl(manifest[sku] || '');
            const imageUrl = explicitImg || fallbackImg;

            const searchBlob = [sku, name, note, catMap[catId].title, sub, tags, services.join(' ')].join(' ').toLowerCase();
            const searchNorm = normalizeSearchText(searchBlob);
            const fuzzyNorm = normalizeSearchText([name, note, sub, tags, services.join(' ')].join(' '));
            const nameNorm = normalizeSearchText(name);
            const nameWords = extractSearchWords(nameNorm);
            const nameWordMasks = buildWordMasks(nameWords);
            const placeNorm = normalizeSearchText(sub + ' ' + catMap[catId].title);
            const searchWords = extractSearchWords(fuzzyNorm);
            const searchWordMasks = buildWordMasks(searchWords);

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
                searchHaystack: searchBlob,
                searchNorm,
                nameNorm,
                nameWords,
                nameWordMasks,
                placeNorm,
                searchWords,
                searchWordMasks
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
                defaultQty: (stepInfo.isWeight && stepInfo.step > 0 && stepInfo.step < 1) ? stepInfo.step : 1,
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
        const onlyWithService = Boolean(opts.onlyWithService);
        const onlyInStock = Boolean(opts.onlyInStock);
        const onlyInHall = Boolean(opts.onlyInHall);
        const sortBy = String(opts.sortBy || 'default');
        const stockMap = (opts.stockMap && typeof opts.stockMap === 'object') ? opts.stockMap : {};

        const rawQueryStr = cleanText(opts.query);
        const normalizedQuery = rawQueryStr ? normalizeSearchText(rawQueryStr) : '';
        const rawTokens = normalizedQuery ? normalizedQuery.split(/\s+/).filter(Boolean) : [];
        const seenTokenKeys = new Set();
        const preparedTokens = [];

        for (let i = 0; i < rawTokens.length && preparedTokens.length < 10; i += 1) {
            const rawPiece = rawTokens[i];
            const hasLatAndLayoutPunct = /[a-z]/i.test(rawPiece) && !/[а-яё]/i.test(rawPiece) && /[,.;'[\]]/.test(rawPiece);
            const stripped = hasLatAndLayoutPunct
                ? rawPiece.replace(/^[()/"'«»!?|+_=-]+|[()/"'«»!?|+_=-]+$/g, '')
                : rawPiece.replace(/^[,.;:()[\]/"'«»!?|+_=-]+|[,.;:()[\]/"'«»!?|+_=-]+$/g, '');
            const norm = hasLatAndLayoutPunct
                ? stripped.replace(/^[,.;:[\]]+|[,.;:]+$/g, '')
                : stripped;
            if (!norm || /^[\s,.;:()[\]/"'«»!?|+_=-]+$/.test(norm)) continue;
            const flipped = normalizeSearchText(flipKeyboardLayout(stripped)).replace(/^[,.;:()[\]/"'«»!?|+_=-]+|[,.;:()[\]/"'«»!?|+_=-]+$/g, '');
            if (seenTokenKeys.has(norm)) continue;
            seenTokenKeys.add(norm);
            preparedTokens.push({
                raw: rawPiece,
                norm,
                flipped: (flipped && flipped !== norm) ? flipped : '',
                normSig: computeWordMask(norm),
                flippedSig: (flipped && flipped !== norm) ? computeWordMask(flipped) : null
            });
        }

        const isSearchMode = preparedTokens.length > 0;
        const isFavCat = activeCategory === FAVORITES_CAT_ID;
        const searchInScope = Boolean(opts.searchInScope);
        const isScopedSearch = Boolean(isSearchMode && searchInScope && activeCategory !== 'all');
        const favSet = new Set();
        if (opts.favoriteSkus instanceof Set) {
            opts.favoriteSkus.forEach((s) => { const c = cleanText(s); if (c) favSet.add(c); });
        } else if (Array.isArray(opts.favoriteSkus)) {
            opts.favoriteSkus.forEach((s) => { const c = cleanText(s); if (c) favSet.add(c); });
        }

        const passesFilters = (it) => {
            if (onlyWithService && !(Array.isArray(it.services) && it.services.length > 0)) return false;
            if (onlyInStock || onlyInHall) {
                const st = evaluateStockEntry(it, stockMap[it.sku]);
                if (onlyInStock && st.known && !st.inStock) return false;
                if (onlyInHall && st.known && !(st.storeQty > 0)) return false;
            }
            return true;
        };

        const catCounts = Object.create(null);
        const allSeen = new Set();
        const favSeen = new Set();
        const catSeen = Object.create(null);
        categories.forEach((c) => {
            catCounts[c.id] = 0;
            catSeen[c.id] = new Set();
        });
        items.forEach((it) => {
            if (!passesFilters(it)) return;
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

        let pool = [];
        const subgroupSet = new Set();
        if (isSearchMode && !isScopedSearch) {
            const seenSearchSkus = new Set();
            items.forEach((it) => {
                if (seenSearchSkus.has(it.sku)) return;
                seenSearchSkus.add(it.sku);
                pool.push(it);
            });
        } else if (isScopedSearch) {
            if (isFavCat) {
                const seenFav = new Set();
                items.forEach((it) => {
                    if (!favSet.has(it.sku) || seenFav.has(it.sku)) return;
                    seenFav.add(it.sku);
                    pool.push(it);
                });
            } else {
                const catPool = items.filter((it) => it.cat === activeCategory);
                catPool.forEach((it) => subgroupSet.add(it.sub));
                const useSub = activeSubgroup !== 'all' && subgroupSet.has(activeSubgroup);
                const subPool = useSub ? catPool.filter((it) => it.sub === activeSubgroup) : catPool;
                const seenScoped = new Set();
                subPool.forEach((it) => {
                    if (!useSub) {
                        if (seenScoped.has(it.sku)) return;
                        seenScoped.add(it.sku);
                    }
                    pool.push(it);
                });
            }
        } else if (isFavCat) {
            const seenFav = new Set();
            items.forEach((it) => {
                if (!favSet.has(it.sku) || seenFav.has(it.sku)) return;
                seenFav.add(it.sku);
                pool.push(it);
            });
        } else if (activeCategory !== 'all') {
            pool = items.filter((it) => it.cat === activeCategory);
            pool.forEach((it) => subgroupSet.add(it.sub));
        } else {
            const seenAll = new Set();
            items.forEach((it) => {
                if (seenAll.has(it.sku)) return;
                seenAll.add(it.sku);
                pool.push(it);
            });
        }

        let visibleItems = pool.filter(passesFilters);
        if (!isSearchMode && !isFavCat && activeSubgroup !== 'all' && subgroupSet.has(activeSubgroup)) {
            visibleItems = visibleItems.filter((it) => it.sub === activeSubgroup);
        }

        const tokenDirectWins = preparedTokens.map(() => 0);
        const tokenFlipWins = preparedTokens.map(() => 0);
        let usedFuzzy = false;
        let searchScores = null;

        if (isSearchMode) {
            searchScores = new Map();
            const scored = [];
            visibleItems.forEach((it, idx) => {
                let totalScore = 0;
                let rowFuzzy = false;
                const usedFlips = [];
                for (let tIdx = 0; tIdx < preparedTokens.length; tIdx += 1) {
                    const tkObj = preparedTokens[tIdx];
                    let sc = scoreTokenAgainstTarget(tkObj.norm, it.searchNorm, it.searchWords, it.searchWordMasks, it.nameNorm, it.nameWords, it.nameWordMasks, it.sku, it.placeNorm, false, tkObj.normSig);
                    let viaFlip = false;
                    if (sc === 0 && tkObj.flipped) {
                        const exactFlipSc = scoreTokenAgainstTarget(tkObj.flipped, it.searchNorm, it.searchWords, it.searchWordMasks, it.nameNorm, it.nameWords, it.nameWordMasks, it.sku, it.placeNorm, false, tkObj.flippedSig);
                        if (exactFlipSc > 0) {
                            sc = Math.max(310, exactFlipSc - 10);
                            viaFlip = true;
                        }
                    }
                    if (sc === 0) {
                        sc = scoreTokenAgainstTarget(tkObj.norm, it.searchNorm, it.searchWords, it.searchWordMasks, it.nameNorm, it.nameWords, it.nameWordMasks, it.sku, it.placeNorm, true, tkObj.normSig);
                        if (sc > 0) rowFuzzy = true;
                    }
                    if (sc === 0 && tkObj.flipped) {
                        const fuzzyFlipSc = scoreTokenAgainstTarget(tkObj.flipped, it.searchNorm, it.searchWords, it.searchWordMasks, it.nameNorm, it.nameWords, it.nameWordMasks, it.sku, it.placeNorm, true, tkObj.flippedSig);
                        if (fuzzyFlipSc > 0) {
                            sc = Math.max(100, fuzzyFlipSc - 15);
                            viaFlip = true;
                            rowFuzzy = true;
                        }
                    }
                    if (sc === 0) return;
                    totalScore += sc;
                    usedFlips.push(viaFlip);
                }
                for (let tIdx = 0; tIdx < preparedTokens.length; tIdx += 1) {
                    if (usedFlips[tIdx]) tokenFlipWins[tIdx] += 1;
                    else tokenDirectWins[tIdx] += 1;
                }
                if (rowFuzzy) usedFuzzy = true;
                searchScores.set(it, totalScore);
                scored.push({ it, totalScore, idx });
            });
            scored.sort((a, b) => (b.totalScore - a.totalScore) || (a.idx - b.idx));
            visibleItems = scored.map((s) => s.it);
        }

        const highlightTokens = [];
        const resolvedWords = [];
        let anyFlipped = false;
        preparedTokens.forEach((tkObj, idx) => {
            if (tokenFlipWins[idx] > tokenDirectWins[idx] && tkObj.flipped) {
                anyFlipped = true;
                highlightTokens.push(tkObj.flipped);
                resolvedWords.push(tkObj.flipped);
            } else {
                highlightTokens.push(tkObj.norm);
                resolvedWords.push(tkObj.norm);
            }
        });

        let sections;
        if (sortBy !== 'default' && visibleItems.length > 0 && SORT_SECTION_TITLES[sortBy]) {
            const sorted = visibleItems.slice().sort((a, b) => {
                if (sortBy === 'name_asc') {
                    return a.name.localeCompare(b.name, 'ru');
                }
                const sa = evaluateStockEntry(a, stockMap[a.sku]);
                const sb = evaluateStockEntry(b, stockMap[b.sku]);
                if (sortBy === 'stock_desc') {
                    if (sa.known !== sb.known) return sa.known ? -1 : 1;
                    if (sb.totalAvail !== sa.totalAvail) return sb.totalAvail - sa.totalAvail;
                    return a.name.localeCompare(b.name, 'ru');
                }
                if (sortBy === 'price_asc') {
                    const pa = sa.livePrice > 0 ? sa.livePrice : Number.POSITIVE_INFINITY;
                    const pb = sb.livePrice > 0 ? sb.livePrice : Number.POSITIVE_INFINITY;
                    if (pa !== pb) return pa - pb;
                    return a.name.localeCompare(b.name, 'ru');
                }
                if (sortBy === 'price_desc') {
                    if (sb.livePrice !== sa.livePrice) return sb.livePrice - sa.livePrice;
                    return a.name.localeCompare(b.name, 'ru');
                }
                return 0;
            });
            visibleItems = sorted;
            sections = [{
                title: SORT_SECTION_TITLES[sortBy],
                isKit: false,
                items: sorted
            }];
        } else {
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
            sections = sectionOrder.map((title) => ({
                title,
                isKit: !isSearchMode && !isFavCat && activeCategory !== 'all' && /^комплект(?:\s|$)/i.test(title),
                items: sectionBuckets[title]
            }));
        }

        return {
            isSearchMode,
            searchInScope: isScopedSearch,
            isFavoritesView: Boolean(isFavCat && !isSearchMode),
            searchMeta: {
                isSearchMode,
                highlightTokens,
                flippedQuery: anyFlipped ? resolvedWords.join(' ') : '',
                usedFuzzy: Boolean(isSearchMode && usedFuzzy)
            },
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
        shouldSkipRow,
        evaluateStockEntry,
        flipKeyboardLayout,
        findHighlightRanges,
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
    const LEFLOW_BRIDGE_CHANNEL = 'leflow-catalog-bridge-v1';
    const LEFLOW_STORE_OVERRIDE_KEY = 'hc_leflow_store_override_v1';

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

    function appendHighlightedText(parentEl, rawText, tokens) {
        const text = String(rawText || '');
        if (!text) return;
        if (!Array.isArray(tokens) || tokens.length === 0) {
            parentEl.textContent = text;
            return;
        }
        const ranges = Core.findHighlightRanges(text, tokens);
        if (!ranges || ranges.length === 0) {
            parentEl.textContent = text;
            return;
        }
        parentEl.textContent = '';
        let pos = 0;
        for (let i = 0; i < ranges.length; i += 1) {
            const start = ranges[i][0];
            const end = ranges[i][1];
            if (start > pos) {
                parentEl.appendChild(document.createTextNode(text.slice(pos, start)));
            }
            const mark = document.createElement('mark');
            mark.className = 'hc-mark';
            mark.textContent = text.slice(start, end);
            parentEl.appendChild(mark);
            pos = end;
        }
        if (pos < text.length) {
            parentEl.appendChild(document.createTextNode(text.slice(pos)));
        }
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
            // Игнорируем ограничения приватного режима или квоты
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

    function formatPriceRub(price) {
        const num = Number(price);
        if (!Number.isFinite(num) || !(num > 0)) return '';
        const rounded = Math.round(num * 100) / 100;
        const formatted = Number.isInteger(rounded)
            ? rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
            : rounded.toFixed(2).replace('.', ',');
        return formatted + ' ₽';
    }

    function formatQtyNum(val) {
        const num = Math.round((Number(val) || 0) * 100) / 100;
        return Number.isInteger(num) ? String(num) : String(num).replace('.', ',');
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
            // Игнорируем ограничения history API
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
            leflowWrap: document.getElementById('hc-leflow-wrap'),
            leflowCityBtn: document.getElementById('hc-leflow-city-btn'),
            leflowCityLabel: document.getElementById('hc-leflow-city-label'),
            leflowCityPopover: document.getElementById('hc-leflow-city-popover'),
            leflowCitySearch: document.getElementById('hc-leflow-city-search'),
            leflowCityList: document.getElementById('hc-leflow-city-list'),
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
            filterServiceBtn: document.getElementById('hc-filter-service-btn'),
            filterInStockBtn: document.getElementById('hc-filter-instock-btn'),
            filterHallBtn: document.getElementById('hc-filter-hall-btn'),
            sortWrap: document.getElementById('hc-sort-wrap'),
            sortSelect: document.getElementById('hc-sort-select'),
            searchHint: document.getElementById('hc-search-hint'),
            main: document.getElementById('hc-catalog-main'),
            scrollTopBtn: document.getElementById('hc-scroll-top-btn'),
            openListBtn: document.getElementById('hc-open-list-btn'),
            selectedCount: document.getElementById('hc-selected-count'),
            dockSummary: document.getElementById('hc-dock-summary'),
            createCartBtn: document.getElementById('hc-create-cart-btn'),
            copyTabBtn: document.getElementById('hc-copy-tab-btn'),
            copySkuBtn: document.getElementById('hc-copy-sku-btn'),
            clearListBtn: document.getElementById('hc-clear-list-btn'),
            listModal: document.getElementById('hc-list-modal'),
            listCloseBtn: document.getElementById('hc-list-close-btn'),
            listBody: document.getElementById('hc-list-modal-body'),
            modalClearBtn: document.getElementById('hc-modal-clear-btn'),
            modalCopySkuBtn: document.getElementById('hc-modal-copy-sku-btn'),
            modalCopyTabBtn: document.getElementById('hc-modal-copy-tab-btn'),
            modalCreateCartBtn: document.getElementById('hc-modal-create-cart-btn'),
            lightboxModal: document.getElementById('hc-lightbox-modal'),
            lightboxSub: document.getElementById('hc-lightbox-sub'),
            lightboxTitle: document.getElementById('hc-lightbox-title'),
            lightboxCloseBtn: document.getElementById('hc-lightbox-close-btn'),
            lightboxImg: document.getElementById('hc-lightbox-img'),
            lightboxImgFallback: document.getElementById('hc-lightbox-img-fallback'),
            lightboxPrev: document.getElementById('hc-lightbox-prev'),
            lightboxNext: document.getElementById('hc-lightbox-next'),
            lightboxCounter: document.getElementById('hc-lightbox-counter'),
            lightboxStrip: document.getElementById('hc-lightbox-strip'),
            lightboxLiveMeta: document.getElementById('hc-lightbox-live-meta'),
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
            onlyWithService: false,
            onlyInStock: false,
            onlyInHall: false,
            sortBy: 'default',
            favorites: new Set(normalizeFavoriteSkus(safeStorageGet(root.localStorage, FAVORITES_STORAGE_KEY))),
            selected: Object.create(null),
            pendingSavedSelection: Object.create(null),
            stockMap: Object.create(null),
            stockInFlight: new Set(),
            stockQueue: new Set(),
            stockQueueTimer: null,
            prefetchTimer: null,
            lastVisibleItems: [],
            cardObserver: null,
            lightboxSku: '',
            lightboxGallery: [],
            lightboxIndex: 0,
            lightboxGallerySeq: 0,
            searchTimer: null,
            scrollTimer: null,
            verifiedSetup: null,
            setupEncryptSeq: 0,
            leflow: {
                connected: false,
                helloInFlight: false,
                helloSeq: 0,
                retryTimers: [],
                creatingCart: false,
                version: '',
                authExpired: false,
                storeId: '115',
                storeName: 'Ижевск',
                regionId: '',
                isOverridden: false,
                stores: [],
                reqSeq: 0,
                pending: new Map(),
                cityPopoverOpen: false
            }
        };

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
            }, 2600);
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

        // Восстанавливаем выбранные позиции; новинки из живой таблицы подхватим в applyCsvText
        try {
            const rawSel = safeStorageGet(root.sessionStorage, SELECTION_STORAGE_KEY);
            if (rawSel) {
                const parsedSel = JSON.parse(rawSel);
                if (parsedSel && typeof parsedSel === 'object') {
                    Object.keys(parsedSel).forEach((sku) => {
                        const qty = Number(parsedSel[sku]);
                        if (!(qty > 0)) return;
                        const item = state.catalog.itemsBySku[sku];
                        if (item) {
                            state.selected[sku] = Core.roundQty(qty, item.isWeight);
                        } else if (/^\d{8}$/.test(sku)) {
                            state.pendingSavedSelection[sku] = qty;
                        }
                    });
                }
            }
        } catch (err) {
            // Пропускаем битый JSON
        }

        function persistSelection() {
            const payload = Object.assign({}, state.pendingSavedSelection, state.selected);
            safeStorageSet(root.sessionStorage, SELECTION_STORAGE_KEY, JSON.stringify(payload));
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

        function syncLightboxAddBtn() {
            if (!dom.lightboxAddBtn || !state.lightboxSku) return;
            const item = state.catalog.itemsBySku[state.lightboxSku];
            if (!item) return;
            const qty = Number(state.selected[item.sku]) || 0;
            dom.lightboxAddBtn.classList.toggle('is-in-list', qty > 0);
            if (qty > 0) {
                dom.lightboxAddBtn.textContent = 'В списке: ' + formatQtyNum(qty) + ' ' + item.unit + ' (+' + formatQtyNum(item.step) + ')';
            } else {
                dom.lightboxAddBtn.textContent = '+ В список';
            }
        }

        function syncAllKitButtons() {
            const kitBtns = dom.main.querySelectorAll('.hc-kit-btn[data-kit-skus]');
            kitBtns.forEach((btn) => {
                const rawSkus = String(btn.getAttribute('data-kit-skus') || '').split(',').filter(Boolean);
                if (rawSkus.length === 0) return;
                const allAdded = rawSkus.every((sku) => (Number(state.selected[sku]) || 0) > 0);
                btn.classList.toggle('is-added', allAdded);
                btn.textContent = allAdded ? '✓ В комплекте' : '+ Весь комплект';
                btn.title = allAdded ? 'Убрать весь комплект из списка' : 'Добавить весь комплект целиком в список';
            });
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

        function buildLiveMetaElements(item, container) {
            while (container.firstChild) container.removeChild(container.firstChild);
            if (!state.leflow.connected) {
                container.hidden = true;
                return;
            }
            const raw = state.stockMap[item.sku];
            const st = Core.evaluateStockEntry(item, raw);

            if (!st.known) {
                if (state.leflow.authExpired) {
                    container.hidden = true;
                    return;
                }
                container.hidden = false;
                const loadEl = document.createElement('span');
                loadEl.className = 'hc-stock-badge is-loading';
                loadEl.textContent = 'Проверяем остаток...';
                container.appendChild(loadEl);
                return;
            }

            container.hidden = false;
            if (st.livePrice > 0) {
                const priceEl = document.createElement('span');
                priceEl.className = 'hc-price-badge';
                priceEl.textContent = formatPriceRub(st.livePrice);
                container.appendChild(priceEl);
            }

            const stockEl = document.createElement('span');
            stockEl.className = 'hc-stock-badge';
            if (st.unavailable || !st.inStock) {
                stockEl.classList.add('is-zero');
                stockEl.textContent = st.unavailable ? 'Нет в продаже (№' + state.leflow.storeId + ')' : 'Нет в наличии (0)';
            } else if (st.dsOnly) {
                stockEl.classList.add('is-ds');
                stockEl.textContent = 'Даркстор: ' + formatQtyNum(st.dsQty) + ' ' + item.unit;
            } else {
                stockEl.classList.add('is-tz');
                const parts = [];
                if (st.tzQty !== null) parts.push('ТЗ ' + formatQtyNum(st.tzQty));
                if (st.whQty > 0) parts.push('Скл ' + formatQtyNum(st.whQty));
                if (parts.length === 0) parts.push('Маг ' + formatQtyNum(st.storeQty));
                if (st.dsQty > 0) parts.push('ДС ' + formatQtyNum(st.dsQty));
                stockEl.textContent = parts.join(' · ');
            }
            container.appendChild(stockEl);
        }

        function patchCardLiveStock(sku) {
            const item = state.catalog.itemsBySku[sku];
            if (!item) return;
            const cards = dom.main.querySelectorAll('.hc-card[data-sku="' + sku + '"]');
            cards.forEach((card) => {
                const liveRow = card.querySelector('.hc-card-live-row');
                if (liveRow) buildLiveMetaElements(item, liveRow);
            });
            if (state.lightboxSku === sku && !dom.lightboxModal.hidden && dom.lightboxLiveMeta) {
                buildLiveMetaElements(item, dom.lightboxLiveMeta);
            }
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
                valEl.textContent = formatQtyNum(qty) + ' ' + item.unit;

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

        function createCardElement(item, highlightTokens) {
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
            appendHighlightedText(titleEl, item.name, highlightTokens);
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
                appendHighlightedText(noteEl, item.note, highlightTokens);
                body.appendChild(noteEl);
            }

            const liveRow = document.createElement('div');
            liveRow.className = 'hc-card-live-row';
            buildLiveMetaElements(item, liveRow);
            body.appendChild(liveRow);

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
            appendHighlightedText(skuTxt, item.sku, highlightTokens);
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

            if (dom.createCartBtn) {
                dom.createCartBtn.hidden = !state.leflow.connected;
                dom.createCartBtn.disabled = count === 0 || state.leflow.creatingCart;
                dom.createCartBtn.textContent = state.leflow.creatingCart ? 'Создаём корзину...' : 'В корзину Магпортала';
            }
            if (dom.modalCreateCartBtn) {
                dom.modalCreateCartBtn.hidden = !state.leflow.connected;
                dom.modalCreateCartBtn.disabled = count === 0 || state.leflow.creatingCart;
                dom.modalCreateCartBtn.textContent = state.leflow.creatingCart ? 'Создаём корзину...' : 'В корзину Магпортала';
            }

            if (count === 0) {
                dom.dockSummary.textContent = 'Выбери позиции кнопкой + или кликни по артикулу, чтобы скопировать';
            } else {
                const sample = selectedSkus.slice(0, 3).map((sku) => sku + ' (' + formatQtyNum(state.selected[sku]) + ')').join(', ');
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
            if (dom.modalCreateCartBtn) {
                dom.modalCreateCartBtn.disabled = selectedSkus.length === 0 || state.leflow.creatingCart;
            }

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
                const st = state.leflow.connected ? Core.evaluateStockEntry(item, state.stockMap[sku]) : null;
                const pricePart = (st && st.livePrice > 0) ? ' · ' + formatPriceRub(st.livePrice) : '';
                metaEl.textContent = 'Арт. ' + item.sku + ' · ' + item.catTitle + pricePart;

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

        function disconnectCardObserver() {
            if (state.cardObserver) {
                try { state.cardObserver.disconnect(); } catch (_) {}
                state.cardObserver = null;
            }
        }

        function queueSkuForStock(sku) {
            if (!state.leflow.connected || state.leflow.authExpired || document.hidden) return;
            if (!sku || state.stockMap[sku] || state.stockInFlight.has(sku)) return;
            state.stockQueue.add(sku);
            if (!state.stockQueueTimer) {
                state.stockQueueTimer = setTimeout(flushStockQueue, 95);
            }
        }

        function scheduleVisiblePrefetch() {
            if (state.prefetchTimer) {
                clearTimeout(state.prefetchTimer);
                state.prefetchTimer = null;
            }
            if (!state.leflow.connected || state.leflow.authExpired || document.hidden) return;
            const needPrefetch = state.onlyInStock || state.onlyInHall || (state.sortBy === 'stock_desc' || state.sortBy === 'price_asc' || state.sortBy === 'price_desc');
            if (!needPrefetch) return;
            const unknown = [];
            for (let i = 0; i < state.lastVisibleItems.length && unknown.length < 20; i += 1) {
                const s = state.lastVisibleItems[i].sku;
                if (!state.stockMap[s] && !state.stockInFlight.has(s) && !state.stockQueue.has(s)) {
                    unknown.push(s);
                }
            }
            if (unknown.length === 0) return;
            state.prefetchTimer = setTimeout(() => {
                state.prefetchTimer = null;
                unknown.forEach((s) => state.stockQueue.add(s));
                flushStockQueue();
            }, 220);
        }

        function syncLeflowHeaderUi() {
            if (!dom.leflowWrap) return;
            dom.leflowWrap.hidden = !state.leflow.connected;
            if (dom.filterInStockBtn) dom.filterInStockBtn.hidden = !state.leflow.connected;
            if (dom.filterHallBtn) dom.filterHallBtn.hidden = !state.leflow.connected;
            if (dom.sortWrap) dom.sortWrap.hidden = !state.leflow.connected;
            renderDock();
            if (!state.leflow.connected) return;

            dom.leflowCityBtn.classList.toggle('is-auth-warn', Boolean(state.leflow.authExpired));
            if (state.leflow.authExpired) {
                dom.leflowCityLabel.textContent = 'ЛеФлоу · войди в Магпортал';
                dom.leflowCityBtn.title = 'Открой или обнови вкладку Магпортала, затем нажми сюда для повтора';
            } else {
                const namePart = state.leflow.storeName ? (state.leflow.storeName + ' ') : '';
                dom.leflowCityLabel.textContent = 'ЛеФлоу · ' + namePart + '№' + state.leflow.storeId;
                dom.leflowCityBtn.title = 'Живые остатки и цены из ЛеФлоу. Кликни, чтобы сменить город или магазин';
            }
        }

        async function flushStockQueue() {
            state.stockQueueTimer = null;
            if (!state.leflow.connected || state.leflow.authExpired || document.hidden) return;
            const batch = [];
            state.stockQueue.forEach((sku) => {
                if (batch.length < 20 && !state.stockMap[sku] && !state.stockInFlight.has(sku)) {
                    batch.push(sku);
                }
            });
            batch.forEach((sku) => {
                state.stockQueue.delete(sku);
                state.stockInFlight.add(sku);
            });
            if (batch.length === 0) return;

            const reqStoreId = state.leflow.storeId;
            const res = await bridgeRequest('FETCH_STOCK_BATCH', {
                skus: batch,
                storeId: state.leflow.storeId,
                regionId: state.leflow.regionId,
                isOverridden: state.leflow.isOverridden,
                forceRefresh: false
            }, 14000);

            batch.forEach((sku) => state.stockInFlight.delete(sku));
            if (!state.leflow.connected || state.leflow.storeId !== reqStoreId) return;

            if (res && res.authExpired) {
                state.leflow.authExpired = true;
                state.stockQueue.clear();
                syncLeflowHeaderUi();
                batch.forEach((sku) => patchCardLiveStock(sku));
                return;
            }

            let sawZeroOrChange = false;
            if (res && res.items && typeof res.items === 'object') {
                Object.keys(res.items).forEach((sku) => {
                    state.stockMap[sku] = res.items[sku];
                    const st = Core.evaluateStockEntry(state.catalog.itemsBySku[sku], res.items[sku]);
                    if (!st.inStock || !(st.storeQty > 0)) sawZeroOrChange = true;
                    patchCardLiveStock(sku);
                });
            }

            if ((state.onlyInStock || state.onlyInHall) && sawZeroOrChange) {
                renderCatalog();
            } else if (state.sortBy === 'stock_desc' || state.sortBy === 'price_asc' || state.sortBy === 'price_desc') {
                if (state.stockQueue.size === 0) {
                    renderCatalog();
                }
            }

            if (state.stockQueue.size > 0) {
                state.stockQueueTimer = setTimeout(flushStockQueue, 80);
            } else {
                scheduleVisiblePrefetch();
            }
        }

        function observeCards(cardList) {
            disconnectCardObserver();
            if (!state.leflow.connected || !Array.isArray(cardList) || cardList.length === 0) return;
            if (typeof IntersectionObserver !== 'function') {
                cardList.slice(0, 20).forEach((card) => queueSkuForStock(card.getAttribute('data-sku')));
                return;
            }
            state.cardObserver = new IntersectionObserver((entries) => {
                for (let i = 0; i < entries.length; i += 1) {
                    const entry = entries[i];
                    if (!entry.isIntersecting) continue;
                    const sku = entry.target.getAttribute('data-sku');
                    if (sku) queueSkuForStock(sku);
                    if (state.cardObserver) state.cardObserver.unobserve(entry.target);
                }
            }, { rootMargin: '260px 0px' });

            for (let i = 0; i < cardList.length; i += 1) {
                const sku = cardList[i].getAttribute('data-sku');
                if (sku && !state.stockMap[sku]) {
                    state.cardObserver.observe(cardList[i]);
                }
            }
            scheduleVisiblePrefetch();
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
                onlyWithService: state.onlyWithService,
                onlyInStock: state.leflow.connected && state.onlyInStock,
                onlyInHall: state.leflow.connected && state.onlyInHall,
                sortBy: state.leflow.connected ? state.sortBy : 'default',
                stockMap: state.stockMap,
                favoriteSkus: state.favorites
            });

            state.lastVisibleItems = filtered.visibleItems || [];

            if (state.activeSubgroup !== 'all' && !filtered.subgroups.includes(state.activeSubgroup)) {
                state.activeSubgroup = 'all';
            }

            dom.matchCounter.textContent = 'Показано: ' + filtered.visibleItems.length;
            dom.searchClear.hidden = !state.query;
            const kbdEl = dom.searchInput.parentNode ? dom.searchInput.parentNode.querySelector('.hc-search-kbd') : null;
            if (kbdEl) kbdEl.hidden = Boolean(state.query);

            if (dom.filterServiceBtn) {
                dom.filterServiceBtn.classList.toggle('is-active', state.onlyWithService);
                dom.filterServiceBtn.setAttribute('aria-pressed', state.onlyWithService ? 'true' : 'false');
            }
            if (dom.filterInStockBtn) {
                dom.filterInStockBtn.classList.toggle('is-active', state.onlyInStock);
                dom.filterInStockBtn.setAttribute('aria-pressed', state.onlyInStock ? 'true' : 'false');
            }
            if (dom.filterHallBtn) {
                dom.filterHallBtn.classList.toggle('is-active', state.onlyInHall);
                dom.filterHallBtn.setAttribute('aria-pressed', state.onlyInHall ? 'true' : 'false');
            }
            if (dom.sortSelect) {
                dom.sortSelect.value = state.sortBy;
            }

            if (dom.searchHint) {
                const sm = filtered.searchMeta || {};
                if (sm.isSearchMode && filtered.visibleItems.length > 0 && (sm.flippedQuery || sm.usedFuzzy)) {
                    dom.searchHint.hidden = false;
                    dom.searchHint.textContent = sm.flippedQuery
                        ? 'Показаны результаты для «' + sm.flippedQuery + '» (исправлена раскладка)'
                        : 'Показаны похожие совпадения с учётом опечаток';
                } else {
                    dom.searchHint.hidden = true;
                    dom.searchHint.textContent = '';
                }
            }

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
                if (cnt === 0 && state.activeCategory !== cat.id) return;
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

            while (dom.main.firstChild) dom.main.removeChild(dom.main.firstChild);

            if (filtered.visibleItems.length === 0) {
                disconnectCardObserver();
                const empty = document.createElement('div');
                empty.className = 'hc-empty';

                const t = document.createElement('h2');
                t.className = 'hc-empty-title';
                const s = document.createElement('p');
                s.className = 'hc-empty-sub';
                const actionBtn = document.createElement('button');
                actionBtn.type = 'button';
                actionBtn.className = 'hc-btn hc-btn-primary';

                if (state.activeCategory === Core.FAVORITES_CAT_ID && !filtered.isSearchMode && !state.onlyWithService && !state.onlyInStock && !state.onlyInHall) {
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
                    s.textContent = 'Попробуй другое слово, артикул или сбрось активные фильтры.';
                    actionBtn.textContent = 'Сбросить фильтры и поиск';
                    actionBtn.addEventListener('click', () => {
                        state.query = '';
                        dom.searchInput.value = '';
                        state.activeCategory = 'all';
                        state.activeSubgroup = 'all';
                        state.searchInScope = false;
                        state.onlyWithService = false;
                        state.onlyInStock = false;
                        state.onlyInHall = false;
                        state.sortBy = 'default';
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

            const highlightTokens = (filtered.searchMeta && filtered.searchMeta.highlightTokens) || [];
            const frag = document.createDocumentFragment();
            const createdCards = [];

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
                    kitBtn.setAttribute('data-kit-skus', sec.items.map((it) => it.sku).join(','));
                    const allAdded = sec.items.every((it) => (Number(state.selected[it.sku]) || 0) > 0);
                    kitBtn.className = 'hc-kit-btn' + (allAdded ? ' is-added' : '');
                    kitBtn.textContent = allAdded ? '✓ В комплекте' : '+ Весь комплект';
                    kitBtn.title = allAdded ? 'Убрать весь комплект из списка' : 'Добавить весь комплект целиком в список';
                    kitBtn.addEventListener('click', () => {
                        const nowAdded = sec.items.every((it) => (Number(state.selected[it.sku]) || 0) > 0);
                        if (nowAdded) {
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
                        syncAllKitButtons();
                        renderDock();
                    });
                    rightWrap.appendChild(kitBtn);
                }

                head.appendChild(h2);
                head.appendChild(rightWrap);
                sectionEl.appendChild(head);

                const grid = document.createElement('div');
                grid.className = 'hc-grid';
                sec.items.forEach((item) => {
                    const cardEl = createCardElement(item, highlightTokens);
                    createdCards.push(cardEl);
                    grid.appendChild(cardEl);
                });

                sectionEl.appendChild(grid);
                frag.appendChild(sectionEl);
            });

            dom.main.appendChild(frag);
            observeCards(createdCards);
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

            delete state.pendingSavedSelection[sku];
            if (next > 0) {
                state.selected[sku] = next;
            } else {
                delete state.selected[sku];
            }

            persistSelection();
            updateCardSelectionState(sku);
            syncAllKitButtons();
            syncLightboxAddBtn();
            renderDock();
            if (!dom.listModal.hidden) {
                renderListModalBody();
            }
        }

        function clearSelection() {
            const skus = Object.keys(state.selected);
            if (skus.length === 0 && Object.keys(state.pendingSavedSelection).length === 0) return;
            state.selected = Object.create(null);
            state.pendingSavedSelection = Object.create(null);
            persistSelection();
            skus.forEach((sku) => updateCardSelectionState(sku));
            syncAllKitButtons();
            syncLightboxAddBtn();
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

        function renderLightboxPhoto() {
            const gallery = state.lightboxGallery;
            const total = gallery.length;
            if (total === 0) {
                dom.lightboxImg.hidden = true;
                dom.lightboxImgFallback.hidden = false;
                dom.lightboxPrev.hidden = true;
                dom.lightboxNext.hidden = true;
                dom.lightboxCounter.hidden = true;
                dom.lightboxStrip.hidden = true;
                return;
            }
            if (state.lightboxIndex < 0 || state.lightboxIndex >= total) {
                state.lightboxIndex = 0;
            }
            const src = gallery[state.lightboxIndex];
            dom.lightboxImgFallback.hidden = true;
            dom.lightboxImg.hidden = false;
            dom.lightboxImg.src = src;
            dom.lightboxImg.alt = dom.lightboxTitle.textContent || 'Фото товара';

            const multi = total > 1;
            dom.lightboxPrev.hidden = !multi;
            dom.lightboxNext.hidden = !multi;
            dom.lightboxCounter.hidden = !multi;
            if (multi) {
                dom.lightboxCounter.textContent = (state.lightboxIndex + 1) + ' / ' + total;
            }

            while (dom.lightboxStrip.firstChild) dom.lightboxStrip.removeChild(dom.lightboxStrip.firstChild);
            dom.lightboxStrip.hidden = !multi;
            if (multi) {
                gallery.forEach((url, idx) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'hc-lightbox-thumb' + (idx === state.lightboxIndex ? ' is-active' : '');
                    btn.title = 'Фото ' + (idx + 1);
                    const im = document.createElement('img');
                    im.src = url;
                    im.alt = 'Миниатюра ' + (idx + 1);
                    btn.appendChild(im);
                    btn.addEventListener('click', () => {
                        state.lightboxIndex = idx;
                        renderLightboxPhoto();
                    });
                    dom.lightboxStrip.appendChild(btn);
                });
            }
        }

        function openLightbox(sku) {
            const item = state.catalog.itemsBySku[sku];
            if (!item) return;
            const liveImg = state.leflow.connected && state.stockMap[sku]
                ? Core.sanitizeImageUrl(state.stockMap[sku].imageUrl || '')
                : '';
            const gallery = [];
            if (item.imageUrl) gallery.push(item.imageUrl);
            if (liveImg && !gallery.includes(liveImg)) gallery.push(liveImg);
            if (gallery.length === 0) return;

            const mySeq = ++state.lightboxGallerySeq;
            state.lightboxSku = sku;
            state.lightboxGallery = gallery;
            state.lightboxIndex = 0;

            dom.lightboxSub.textContent = item.catTitle + ' · ' + item.sub;
            dom.lightboxTitle.textContent = item.name;
            dom.lightboxNote.textContent = item.note || '';
            dom.lightboxNote.hidden = !item.note;
            dom.lightboxSkuBtn.textContent = 'Арт. ' + item.sku;
            syncLightboxFavBtn();
            syncLightboxAddBtn();

            if (dom.lightboxLiveMeta) {
                buildLiveMetaElements(item, dom.lightboxLiveMeta);
            }

            const extUrl = buildExtProductUrl(item.sku);
            if (extUrl) {
                dom.lightboxExtLink.href = extUrl;
                dom.lightboxExtLink.hidden = false;
            } else {
                dom.lightboxExtLink.hidden = true;
            }

            renderLightboxPhoto();
            dom.lightboxModal.hidden = false;

            if (state.leflow.connected && !state.leflow.authExpired) {
                bridgeRequest('FETCH_GALLERY', {
                    sku,
                    storeId: state.leflow.storeId,
                    regionId: state.leflow.regionId,
                    isOverridden: state.leflow.isOverridden
                }, 9500).then((res) => {
                    if (mySeq !== state.lightboxGallerySeq || state.lightboxSku !== sku || dom.lightboxModal.hidden) return;
                    if (!res || !Array.isArray(res.images) || res.images.length === 0) return;
                    const merged = gallery.slice();
                    res.images.forEach((u) => {
                        const clean = Core.sanitizeImageUrl(u);
                        if (clean && !merged.includes(clean)) merged.push(clean);
                    });
                    if (merged.length > gallery.length) {
                        state.lightboxGallery = merged;
                        renderLightboxPhoto();
                    }
                });
            }
        }

        function closeLightbox() {
            dom.lightboxModal.hidden = true;
            state.lightboxSku = '';
            state.lightboxGallery = [];
            state.lightboxIndex = 0;
            state.lightboxGallerySeq += 1;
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

        function applyCsvText(csvText, sourceLabel) {
            const rows = Core.parseCsv(csvText);
            const nextCatalog = Core.rowsToCatalog(rows, manifest);
            if (nextCatalog.items.length === 0) {
                return false;
            }
            state.catalog = nextCatalog;
            Object.keys(state.pendingSavedSelection).forEach((sku) => {
                const item = nextCatalog.itemsBySku[sku];
                const qty = Number(state.pendingSavedSelection[sku]);
                if (item && qty > 0) {
                    state.selected[sku] = Core.roundQty(qty, item.isWeight);
                    delete state.pendingSavedSelection[sku];
                }
            });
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

        // ─── Мост к расширению ЛеФлоу ─────────────────────────────────────────

        function bridgeRequest(type, payload, timeoutMs) {
            const ownOrigin = (root.location && root.location.origin && root.location.origin !== 'null')
                ? root.location.origin
                : '*';
            const reqId = 'hc_' + (++state.leflow.reqSeq);
            return new Promise((resolve) => {
                const timer = setTimeout(() => {
                    state.leflow.pending.delete(reqId);
                    resolve(null);
                }, timeoutMs || 8000);
                state.leflow.pending.set(reqId, (res) => {
                    clearTimeout(timer);
                    resolve(res || null);
                });
                try {
                    root.postMessage({
                        channel: LEFLOW_BRIDGE_CHANNEL,
                        dir: 'page->ext',
                        reqId,
                        type,
                        payload: payload || {}
                    }, ownOrigin);
                } catch (_) {
                    clearTimeout(timer);
                    state.leflow.pending.delete(reqId);
                    resolve(null);
                }
            });
        }

        function renderCityList(queryStr) {
            if (!dom.leflowCityList) return;
            while (dom.leflowCityList.firstChild) dom.leflowCityList.removeChild(dom.leflowCityList.firstChild);
            const q = Core.cleanText(queryStr).toLowerCase();
            const stores = Array.isArray(state.leflow.stores) ? state.leflow.stores : [];
            const matched = q
                ? stores.filter((s) => String(s.storeId).includes(q) || String(s.name || '').toLowerCase().includes(q))
                : stores;
            if (matched.length === 0) {
                const empty = document.createElement('div');
                empty.className = 'hc-city-item-num';
                empty.textContent = 'Магазин не найден';
                dom.leflowCityList.appendChild(empty);
                return;
            }
            const frag = document.createDocumentFragment();
            matched.slice(0, 80).forEach((s) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'hc-city-item' + (s.storeId === state.leflow.storeId ? ' is-active' : '');
                const nameSpan = document.createElement('span');
                nameSpan.textContent = s.name || ('Магазин №' + s.storeId);
                const numSpan = document.createElement('span');
                numSpan.className = 'hc-city-item-num';
                numSpan.textContent = '№' + s.storeId;
                btn.appendChild(nameSpan);
                btn.appendChild(numSpan);
                btn.addEventListener('click', () => selectBridgeStore(s));
                frag.appendChild(btn);
            });
            dom.leflowCityList.appendChild(frag);
        }

        function closeCityPopover() {
            if (!dom.leflowCityPopover) return;
            state.leflow.cityPopoverOpen = false;
            dom.leflowCityPopover.hidden = true;
            dom.leflowCityBtn.setAttribute('aria-expanded', 'false');
        }

        function openCityPopover() {
            if (!dom.leflowCityPopover || !state.leflow.connected) return;
            state.leflow.cityPopoverOpen = true;
            dom.leflowCityPopover.hidden = false;
            dom.leflowCityBtn.setAttribute('aria-expanded', 'true');
            if (dom.leflowCitySearch) {
                dom.leflowCitySearch.value = '';
                renderCityList('');
                dom.leflowCitySearch.focus();
            }
        }

        async function loadBridgeCachedStock() {
            if (!state.leflow.connected) return;
            const reqStoreId = state.leflow.storeId;
            const res = await bridgeRequest('GET_CACHED_STOCK', {
                storeId: state.leflow.storeId,
                regionId: state.leflow.regionId
            }, 3500);
            if (!state.leflow.connected || state.leflow.storeId !== reqStoreId) return;
            if (res && res.items && typeof res.items === 'object') {
                Object.keys(res.items).forEach((sku) => {
                    state.stockMap[sku] = res.items[sku];
                });
            }
            renderCatalog();
        }

        async function selectBridgeStore(store) {
            if (!store || !store.storeId) return;
            closeCityPopover();
            state.leflow.storeId = String(store.storeId);
            state.leflow.storeName = String(store.name || ('Магазин №' + store.storeId));
            state.leflow.regionId = String(store.regionId || '');
            state.leflow.isOverridden = true;
            state.leflow.authExpired = false;
            state.stockMap = Object.create(null);
            state.stockInFlight.clear();
            state.stockQueue.clear();
            safeStorageSet(root.sessionStorage, LEFLOW_STORE_OVERRIDE_KEY, JSON.stringify({
                storeId: state.leflow.storeId,
                name: state.leflow.storeName,
                regionId: state.leflow.regionId
            }));
            syncLeflowHeaderUi();
            await loadBridgeCachedStock();
        }

        function clearLeflowRetryTimers() {
            if (!Array.isArray(state.leflow.retryTimers)) return;
            state.leflow.retryTimers.forEach((id) => clearTimeout(id));
            state.leflow.retryTimers.length = 0;
        }

        async function applyHelloResponse(res) {
            if (!res || !res.ok || state.leflow.connected) return;
            state.leflow.connected = true;
            clearLeflowRetryTimers();
            state.leflow.version = String(res.version || '');
            state.leflow.authExpired = false;
            if (Array.isArray(res.stores) && res.stores.length > state.leflow.stores.length) {
                state.leflow.stores = res.stores;
            }

            const rawOverride = safeStorageGet(root.sessionStorage, LEFLOW_STORE_OVERRIDE_KEY);
            let appliedOverride = false;
            if (rawOverride) {
                try {
                    const ov = JSON.parse(rawOverride);
                    if (ov && ov.storeId) {
                        state.leflow.storeId = String(ov.storeId);
                        state.leflow.storeName = String(ov.name || ('Магазин №' + ov.storeId));
                        state.leflow.regionId = String(ov.regionId || '');
                        state.leflow.isOverridden = true;
                        appliedOverride = true;
                    }
                } catch (_) {}
            }
            if (!appliedOverride && res.activeStore && res.activeStore.storeId) {
                state.leflow.storeId = String(res.activeStore.storeId);
                state.leflow.storeName = String(res.activeStore.name || ('Магазин №' + res.activeStore.storeId));
                state.leflow.regionId = String(res.activeStore.regionId || '');
                state.leflow.isOverridden = false;
            }
            syncLeflowHeaderUi();
            await loadBridgeCachedStock();
        }

        async function connectLeflowBridge(force) {
            if (state.leflow.connected) return;
            if (!force && state.leflow.helloInFlight) return;
            const seq = ++state.leflow.helloSeq;
            state.leflow.helloInFlight = true;
            try {
                const res = await bridgeRequest('HELLO', {}, 4000);
                await applyHelloResponse(res);
            } finally {
                if (state.leflow.helloSeq === seq) {
                    state.leflow.helloInFlight = false;
                }
            }
        }

        async function handleCreateMagportalCart() {
            if (!state.leflow.connected || state.leflow.creatingCart) return;
            const selectedSkus = Object.keys(state.selected).filter((sku) => state.catalog.itemsBySku[sku] && state.selected[sku] > 0);
            if (selectedSkus.length === 0) return;

            const tabText = Core.buildClipboardText(state.selected, state.catalog.itemsBySku, 'tab');
            if (tabText) copyTextToClipboard(tabText).catch(() => {});

            const apiItems = selectedSkus.map((sku) => ({
                sku,
                name: state.catalog.itemsBySku[sku].name,
                amount: state.selected[sku]
            }));

            state.leflow.creatingCart = true;
            renderDock();
            try {
                const res = await bridgeRequest('CREATE_CART', {
                    items: apiItems,
                    storeId: state.leflow.storeId
                }, 22000);
                if (res && res.ok) {
                    closeListModal();
                    state.selected = Object.create(null);
                    state.pendingSavedSelection = Object.create(null);
                    persistSelection();
                    selectedSkus.forEach((sku) => updateCardSelectionState(sku));
                    syncAllKitButtons();
                    syncLightboxAddBtn();
                    showToast('Корзина открыта в Магпортале (' + apiItems.length + ' поз.)!');
                } else if (res && res.authExpired) {
                    state.leflow.authExpired = true;
                    syncLeflowHeaderUi();
                    showToast('Войди в Магпортал в соседней вкладке (список скопирован в буфер)', true);
                } else {
                    showToast('Не удалось открыть корзину, список скопирован в буфер', true);
                }
            } finally {
                state.leflow.creatingCart = false;
                renderDock();
            }
        }

        function onBridgeMessage(ev) {
            if (!ev || ev.source !== root) return;
            const ownOrigin = (root.location && root.location.origin) || '';
            if (ownOrigin && ownOrigin !== 'null' && ev.origin !== ownOrigin) return;
            const msg = ev.data;
            if (!msg || typeof msg !== 'object' || msg.channel !== LEFLOW_BRIDGE_CHANNEL || msg.dir !== 'ext->page') return;

            if (msg.type === 'READY') {
                if (!state.leflow.connected) {
                    connectLeflowBridge(true);
                }
                return;
            }
            if (msg.type === 'STORES_UPDATED') {
                if (Array.isArray(msg.stores) && msg.stores.length > 0) {
                    state.leflow.stores = msg.stores;
                    if (state.leflow.cityPopoverOpen) {
                        renderCityList(dom.leflowCitySearch ? dom.leflowCitySearch.value : '');
                    }
                }
                return;
            }
            const reqId = String(msg.reqId || '');
            const cb = state.leflow.pending.get(reqId);
            if (cb) {
                state.leflow.pending.delete(reqId);
                cb(msg);
            } else if (msg.type === 'HELLO_RES' && msg.ok === true && !state.leflow.connected) {
                applyHelloResponse(msg);
            }
        }

        // ─── Слушатели событий ───────────────────────────────────────────────
        dom.themeBtn.addEventListener('click', () => {
            const curr = document.documentElement.getAttribute('data-theme');
            applyTheme(curr === 'dark' ? 'light' : 'dark');
        });

        dom.refreshBtn.addEventListener('click', async () => {
            loadRemoteSheet(true);
            if (state.leflow.connected) {
                state.leflow.authExpired = false;
                state.stockMap = Object.create(null);
                state.stockInFlight.clear();
                state.stockQueue.clear();
                await bridgeRequest('CLEAR_STORE_CACHE', {
                    storeId: state.leflow.storeId,
                    regionId: state.leflow.regionId
                }, 2500);
                syncLeflowHeaderUi();
                renderCatalog();
            }
        });

        const applySearchNow = () => {
            if (state.searchTimer) {
                clearTimeout(state.searchTimer);
                state.searchTimer = null;
            }
            state.query = dom.searchInput.value || '';
            renderCatalog();
        };

        dom.searchInput.addEventListener('input', () => {
            if (state.searchTimer) clearTimeout(state.searchTimer);
            state.searchTimer = setTimeout(applySearchNow, 95);
        });

        dom.searchInput.addEventListener('keydown', (event) => {
            if (event && event.key === 'Enter') {
                applySearchNow();
            }
        });

        dom.searchClear.addEventListener('click', () => {
            if (state.searchTimer) {
                clearTimeout(state.searchTimer);
                state.searchTimer = null;
            }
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

        if (dom.filterServiceBtn) {
            dom.filterServiceBtn.addEventListener('click', () => {
                state.onlyWithService = !state.onlyWithService;
                renderCatalog();
            });
        }
        if (dom.filterInStockBtn) {
            dom.filterInStockBtn.addEventListener('click', () => {
                state.onlyInStock = !state.onlyInStock;
                renderCatalog();
            });
        }
        if (dom.filterHallBtn) {
            dom.filterHallBtn.addEventListener('click', () => {
                state.onlyInHall = !state.onlyInHall;
                renderCatalog();
            });
        }
        if (dom.sortSelect) {
            dom.sortSelect.addEventListener('change', () => {
                state.sortBy = dom.sortSelect.value || 'default';
                renderCatalog();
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

        if (dom.createCartBtn) dom.createCartBtn.addEventListener('click', handleCreateMagportalCart);
        if (dom.modalCreateCartBtn) dom.modalCreateCartBtn.addEventListener('click', handleCreateMagportalCart);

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
        dom.lightboxImg.addEventListener('error', () => {
            dom.lightboxImg.hidden = true;
            dom.lightboxImgFallback.hidden = false;
        });
        dom.lightboxPrev.addEventListener('click', (event) => {
            event.stopPropagation();
            if (state.lightboxGallery.length <= 1) return;
            state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxGallery.length) % state.lightboxGallery.length;
            renderLightboxPhoto();
        });
        dom.lightboxNext.addEventListener('click', (event) => {
            event.stopPropagation();
            if (state.lightboxGallery.length <= 1) return;
            state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxGallery.length;
            renderLightboxPhoto();
        });
        dom.lightboxSkuBtn.addEventListener('click', () => {
            if (state.lightboxSku) handleCopySku(state.lightboxSku, dom.lightboxSkuBtn);
        });
        dom.lightboxAddBtn.addEventListener('click', () => {
            if (!state.lightboxSku) return;
            const current = Number(state.selected[state.lightboxSku]) || 0;
            adjustSelection(state.lightboxSku, current > 0 ? 'inc' : 'add');
            const updatedQty = Number(state.selected[state.lightboxSku]) || 0;
            const item = state.catalog.itemsBySku[state.lightboxSku];
            showToast('Позиция ' + state.lightboxSku + ': ' + formatQtyNum(updatedQty) + ' ' + (item ? item.unit : 'шт.'));
        });
        if (dom.lightboxFavBtn) {
            dom.lightboxFavBtn.addEventListener('click', () => {
                if (state.lightboxSku) toggleFavorite(state.lightboxSku);
            });
        }

        if (dom.leflowCityBtn) {
            dom.leflowCityBtn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (state.leflow.authExpired) {
                    state.leflow.authExpired = false;
                    syncLeflowHeaderUi();
                    renderCatalog();
                    return;
                }
                if (state.leflow.cityPopoverOpen) closeCityPopover();
                else openCityPopover();
            });
        }
        if (dom.leflowCitySearch) {
            dom.leflowCitySearch.addEventListener('input', () => {
                renderCityList(dom.leflowCitySearch.value || '');
            });
        }

        const onDocumentOutsideClick = (event) => {
            if (state.leflow.cityPopoverOpen && dom.leflowWrap && !dom.leflowWrap.contains(event.target)) {
                closeCityPopover();
            }
        };
        document.addEventListener('click', onDocumentOutsideClick);

        const onStorageFavSync = (event) => {
            if (!event || event.key !== FAVORITES_STORAGE_KEY) return;
            state.favorites = new Set(normalizeFavoriteSkus(event.newValue));
            renderCatalog();
            syncLightboxFavBtn();
        };
        root.addEventListener('storage', onStorageFavSync);

        const onScrollCheck = () => {
            if (state.scrollTimer) return;
            state.scrollTimer = setTimeout(() => {
                state.scrollTimer = null;
                if (dom.scrollTopBtn) {
                    const y = root.scrollY || document.documentElement.scrollTop || 0;
                    dom.scrollTopBtn.hidden = y < 420;
                }
            }, 90);
        };
        root.addEventListener('scroll', onScrollCheck, { passive: true });
        if (dom.scrollTopBtn) {
            dom.scrollTopBtn.addEventListener('click', () => {
                if (typeof root.scrollTo === 'function') {
                    root.scrollTo({ top: 0, behavior: 'smooth' });
                } else {
                    document.documentElement.scrollTop = 0;
                }
            });
        }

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

        const onDocKeydown = (event) => {
            if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
                const tag = event.target && event.target.tagName ? event.target.tagName.toUpperCase() : '';
                if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
                    event.preventDefault();
                    dom.searchInput.focus();
                    dom.searchInput.select();
                }
            } else if (!dom.lightboxModal.hidden && state.lightboxGallery.length > 1 && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                event.preventDefault();
                const dir = event.key === 'ArrowRight' ? 1 : -1;
                state.lightboxIndex = (state.lightboxIndex + dir + state.lightboxGallery.length) % state.lightboxGallery.length;
                renderLightboxPhoto();
            } else if (event.key === 'Escape') {
                if (state.leflow.cityPopoverOpen) {
                    closeCityPopover();
                } else if (!dom.setupModal.hidden) {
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
        };
        document.addEventListener('keydown', onDocKeydown);

        root.addEventListener('message', onBridgeMessage);
        const onPageHide = () => {
            disconnectCardObserver();
            clearLeflowRetryTimers();
            if (state.searchTimer) clearTimeout(state.searchTimer);
            if (state.stockQueueTimer) clearTimeout(state.stockQueueTimer);
            if (state.prefetchTimer) clearTimeout(state.prefetchTimer);
            if (state.scrollTimer) clearTimeout(state.scrollTimer);
            state.leflow.pending.clear();
            root.removeEventListener('message', onBridgeMessage);
            root.removeEventListener('storage', onStorageFavSync);
            root.removeEventListener('scroll', onScrollCheck);
            document.removeEventListener('click', onDocumentOutsideClick);
            document.removeEventListener('keydown', onDocKeydown);
        };
        root.addEventListener('pagehide', onPageHide, { once: true });

        // Первичный автономный рендер, фоновая Google Таблица и рукопожатие с ЛеФлоу (если установлен)
        renderCatalog();
        loadRemoteSheet(false);
        connectLeflowBridge(false);
        [400, 1400, 3000].forEach((ms) => {
            state.leflow.retryTimers.push(setTimeout(() => {
                if (!state.leflow.connected) connectLeflowBridge(true);
            }, ms));
        });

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
