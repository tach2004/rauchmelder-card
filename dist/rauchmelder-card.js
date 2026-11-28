"use strict";
/** MIT licensed. No network access outside Home Assistant. */
var Rauchmelder;
(function (Rauchmelder) {
    Rauchmelder.fields = {
        smoke: 'Rauch erkannt', alarm: 'Alarmsteuerung', sensitivity: 'Empfindlichkeit', aqi: 'Luftqualitätsindex',
        battery: 'Batterie', eco2: 'eCO₂', humidity: 'Luftfeuchtigkeit', illuminance: 'Helligkeit',
        last_seen: 'Zuletzt gesehen', linkquality: 'Verbindungsqualität', siren_state: 'Sirenenstatus',
        temperature: 'Temperatur', heartbeat: 'LED-Heartbeat', pre_alarm: 'Voralarmfunktion', self_test: 'Selbsttest'
    };
    Rauchmelder.info = {
        fire: { label: 'Rauchalarm', color: '#ff505b', rank: 8 }, pre: { label: 'Voralarm', color: '#ffad42', rank: 7 },
        burglar: { label: 'Einbruchalarm', color: '#bf86ff', rank: 6 }, test: { label: 'Selbsttest', color: '#55c6ff', rank: 3 },
        offline: { label: 'Nicht erreichbar', color: '#a2a9b0', rank: 5 }, unknown: { label: 'Status unbekannt', color: '#a2a9b0', rank: 4 },
        battery: { label: 'Batteriewarnung', color: '#f3d45d', rank: 2 }, ok: { label: 'Kein Rauch', color: '#5bf58b', rank: 1 }
    };
    Rauchmelder.domain = (f) => f === 'smoke' ? 'binary_sensor' : f === 'alarm' || f === 'sensitivity' ? 'select' : ['heartbeat', 'pre_alarm', 'self_test'].includes(f) ? 'switch' : 'sensor';
    function entityId(s, d) { return typeof s === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(s) && (!d || s.startsWith(d + '.')); }
    Rauchmelder.entityId = entityId;
    function localImage(s) { return typeof s === 'string' && /^\/(?:local|api\/image\/serve)\/[A-Za-z0-9_./-]+$/.test(s) && !s.includes('..') && !s.includes('//') ? s : ''; }
    Rauchmelder.localImage = localImage;
    function bounded(n, min, max, def) { return typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; }
    function normalize(raw) {
        const devices = [];
        const used = new Set();
        for (const item of Array.isArray(raw.devices) ? raw.devices : []) {
            if (!item || typeof item !== 'object')
                continue;
            const id = typeof item.id === 'string' && item.id ? item.id : `device-${devices.length + 1}`;
            if (used.has(id))
                throw new Error('Geräte-ID doppelt vergeben.');
            used.add(id);
            const entities = {};
            for (const f of Object.keys(Rauchmelder.fields)) {
                const v = item.entities?.[f];
                if (entityId(v, Rauchmelder.domain(f)))
                    entities[f] = v;
            }
            devices.push({ id, name: typeof item.name === 'string' && item.name.trim() ? item.name : 'Rauchmelder', x: bounded(item.x, 0, 100, 50), y: bounded(item.y, 0, 100, 50),
                mobile_x: bounded(item.mobile_x, 0, 100, bounded(item.x, 0, 100, 50)), mobile_y: bounded(item.mobile_y, 0, 100, bounded(item.y, 0, 100, 50)), entities,
                ...(entityId(item.availability, 'binary_sensor') ? { availability: item.availability } : {}) });
        }
        return { type: 'custom:rauchmelder-card', title: typeof raw.title === 'string' ? raw.title : 'Rauchmelder-Zentrale', house_image: localImage(raw.house_image), devices, controls: raw.controls === true, animations: raw.animations !== false,
            battery_warning: bounded(raw.battery_warning, 0, 100, 20), max_age_minutes: bounded(raw.max_age_minutes, 0, 10080, 1500), ...(entityId(raw.alarm_panel, 'alarm_control_panel') ? { alarm_panel: raw.alarm_panel } : {}) };
    }
    Rauchmelder.normalize = normalize;
    Rauchmelder.get = (h, d, f) => h?.states[d.entities[f] || ''];
    Rauchmelder.known = (s) => !!s && !['unknown', 'unavailable', ''].includes(s.state);
    function batteryLevel(state) {
        if (!Rauchmelder.known(state) || !state.state.trim())
            return;
        const level = Number(state.state);
        if (Number.isFinite(level) && level >= 0 && level <= 100)
            return level;
    }
    function status(h, d, c, now = Date.now()) {
        const smoke = Rauchmelder.get(h, d, 'smoke'), siren = Rauchmelder.get(h, d, 'siren_state');
        const mode = siren?.state;
        // Report an existing alarm even if the connection subsequently becomes unavailable.
        if (smoke?.state === 'on' || mode === 'fire')
            return 'fire';
        if (mode === 'pre_alarm')
            return 'pre';
        if (mode === 'burglar')
            return 'burglar';
        const available = d.availability ? h?.states[d.availability] : undefined;
        if (smoke?.state === 'unavailable' || siren?.state === 'unavailable' || available?.state === 'off' || available?.state === 'unavailable')
            return 'offline';
        if (d.availability && available?.state !== 'on')
            return 'unknown';
        const seen = Rauchmelder.get(h, d, 'last_seen');
        if (d.entities.last_seen && c.max_age_minutes > 0) {
            const time = Rauchmelder.known(seen) ? Date.parse(seen.state) : NaN;
            if (!Number.isFinite(time) || time > now + 300000)
                return 'unknown';
            if (now - time > c.max_age_minutes * 60000)
                return 'offline';
        }
        if (smoke?.state !== 'off' || !Rauchmelder.known(siren) || !['clear', 'self_test'].includes(mode || ''))
            return 'unknown';
        if (mode === 'self_test')
            return 'test';
        const battery = batteryLevel(Rauchmelder.get(h, d, 'battery'));
        if (battery !== undefined && battery <= c.battery_warning)
            return 'battery';
        if (d.entities.battery && battery === undefined)
            return 'unknown';
        return 'ok';
    }
    Rauchmelder.status = status;
    function summary(h, c, now = Date.now()) {
        const states = c.devices.map(d => status(h, d, c, now));
        return { states, worst: states.reduce((a, b) => Rauchmelder.info[b].rank > Rauchmelder.info[a].rank ? b : a, states.length ? 'ok' : 'unknown'),
            normal: states.filter(s => s === 'ok').length, alarms: states.filter(s => ['fire', 'pre', 'burglar'].includes(s)).length,
            offline: states.filter(s => s === 'offline' || s === 'unknown').length,
            batteries: c.devices.filter(d => {
                const battery = batteryLevel(Rauchmelder.get(h, d, 'battery'));
                return battery !== undefined && battery <= c.battery_warning;
            }).length };
    }
    Rauchmelder.summary = summary;
    function display(s, f) {
        if (!Rauchmelder.known(s))
            return '—';
        if (f === 'last_seen') {
            const t = Date.parse(s.state);
            return Number.isFinite(t) ? new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '—';
        }
        if (s.state === 'on')
            return 'Ein';
        if (s.state === 'off')
            return 'Aus';
        const labels = { clear: 'Ruhe', pre_alarm: 'Voralarm', fire: 'Feueralarm', burglar: 'Einbruchalarm', self_test: 'Selbsttest', stop: 'Stopp', low: 'Niedrig', medium: 'Mittel', high: 'Hoch' };
        if (Object.hasOwn(labels, s.state))
            return labels[s.state];
        const n = Number(s.state);
        return (Number.isFinite(n) ? n.toLocaleString('de-DE', { maximumFractionDigits: 2 }) : s.state) + (typeof s.attributes.unit_of_measurement === 'string' ? ' ' + s.attributes.unit_of_measurement : '');
    }
    Rauchmelder.display = display;
    function suggest(h, smoke) {
        if (!h || !entityId(smoke, 'binary_sensor'))
            return {};
        const found = { smoke };
        const base = smoke.replace(/^binary_sensor\./, '').replace(/_smoke$/, '');
        const dev = h.entities?.[smoke]?.device_id;
        for (const f of Object.keys(Rauchmelder.fields)) {
            if (f === 'smoke')
                continue;
            const matches = Object.keys(h.states).filter(id => entityId(id, Rauchmelder.domain(f)) && id.endsWith('_' + f) && (dev ? h.entities?.[id]?.device_id === dev : id === Rauchmelder.domain(f) + '.' + base + '_' + f));
            if (matches.length === 1)
                found[f] = matches[0];
        }
        return found;
    }
    Rauchmelder.suggest = suggest;
    function command(h, d, c, a) {
        if (!c.controls || !h || !['burglar', 'self_test', 'stop'].includes(a))
            return;
        const s = status(h, d, c);
        const id = d.entities.alarm;
        const target = a === 'self_test' ? d.entities.self_test : id;
        if (!target || c.devices.filter(x => (a === 'self_test' ? x.entities.self_test : x.entities.alarm) === target).length !== 1)
            return;
        const registry = h.entities;
        const smokeDevice = registry?.[d.entities.smoke || '']?.device_id;
        if (!smokeDevice || registry?.[target]?.device_id !== smokeDevice ||
            registry?.[d.entities.siren_state || '']?.device_id !== smokeDevice)
            return;
        if (d.entities.last_seen && registry?.[d.entities.last_seen]?.device_id !== smokeDevice)
            return;
        if (Rauchmelder.get(h, d, 'smoke')?.state !== 'off')
            return;
        if (a === 'self_test' && ['ok', 'battery'].includes(s) && entityId(d.entities.self_test, 'switch') && Rauchmelder.known(Rauchmelder.get(h, d, 'self_test')) && Rauchmelder.get(h, d, 'self_test')?.state === 'off')
            return { domain: 'switch', service: 'turn_on', data: { entity_id: d.entities.self_test } };
        if (a === 'self_test')
            return;
        if ((a === 'burglar' && !['ok', 'battery'].includes(s)) || (a === 'stop' && s !== 'burglar'))
            return;
        if (a === 'stop') {
            const seen = Rauchmelder.get(h, d, 'last_seen');
            const siren = Rauchmelder.get(h, d, 'siren_state');
            const reports = [Rauchmelder.known(seen) ? seen.state : '', siren?.last_updated ?? ''];
            const now = Date.now();
            const maxAge = Math.min(c.max_age_minutes * 60000, 120000);
            if (maxAge === 0 || !reports.every(report => {
                const age = now - Date.parse(report);
                return age >= 0 && age <= maxAge;
            }))
                return;
            if (d.availability && h.states[d.availability]?.state !== 'on')
                return;
        }
        const state = Rauchmelder.get(h, d, 'alarm');
        if (!entityId(id, 'select') || !Rauchmelder.known(state) || !Array.isArray(state.attributes.options) || !state.attributes.options.includes(a))
            return;
        return { domain: 'select', service: 'select_option', data: { entity_id: id, option: a } };
    }
    Rauchmelder.command = command;
})(Rauchmelder || (Rauchmelder = {}));
var Rauchmelder;
(function (Rauchmelder) {
    function el(tag, cls = '', text) { const x = document.createElement(tag); if (cls)
        x.className = cls; if (text !== undefined)
        x.textContent = text; return x; }
    Rauchmelder.el = el;
    function button(text, action, cls = '', disabled = false) { const b = el('button', cls, text); b.type = 'button'; b.disabled = disabled; b.addEventListener('click', action); return b; }
    Rauchmelder.button = button;
    function detector() {
        const ns = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(ns, 'svg');
        svg.setAttribute('viewBox', '0 0 150 84');
        svg.setAttribute('aria-hidden', 'true');
        const rect = (x, y, w, h, r, fill, stroke = 'none') => { const n = document.createElementNS(ns, 'rect'); for (const [k, v] of Object.entries({ x, y, width: w, height: h, rx: r, fill, stroke }))
            n.setAttribute(k, String(v)); svg.append(n); };
        rect(13, 8, 124, 62, 19, '#929da4', '#687680');
        rect(10, 13, 130, 64, 19, '#e6e8e9', '#aab4bc');
        rect(18, 20, 114, 48, 15, '#67747d');
        for (let y = 25; y <= 63; y += 4)
            for (let x = 24; x <= 126; x += 4) {
                if (x > 42 && x < 108 && y > 30 && y < 59)
                    continue;
                const dot = document.createElementNS(ns, 'circle');
                dot.setAttribute('cx', String(x));
                dot.setAttribute('cy', String(y));
                dot.setAttribute('r', '0.85');
                dot.setAttribute('fill', '#c7ced2');
                svg.append(dot);
            }
        rect(41, 28, 68, 32, 9, '#e3e7e8', '#9da9af');
        return svg;
    }
    Rauchmelder.detector = detector;
    function house(c) {
        const area = el('div');
        const stage = el('div', 'house');
        area.append(stage);
        const showHint = (text) => {
            stage.classList.add('house-empty');
            area.append(el('p', 'muted house-hint', text));
        };
        if (c.house_image) {
            const img = el('img', 'house-image');
            img.alt = 'Hausübersicht';
            img.referrerPolicy = 'no-referrer';
            img.src = c.house_image;
            img.addEventListener('load', () => {
                if (img.naturalWidth && img.naturalHeight)
                    stage.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight;
            });
            img.addEventListener('error', () => {
                img.remove();
                showHint('Hausbild nicht verfügbar');
            });
            stage.append(img);
        }
        else {
            showHint('Lokales Hausbild im Karteneditor auswählen');
        }
        return { area, stage };
    }
    Rauchmelder.house = house;
    function stateText(s) { return Rauchmelder.info[s].label; }
    Rauchmelder.stateText = stateText;
    function colored(node, s) { node.style.setProperty('--status', Rauchmelder.info[s].color); node.dataset.status = s; return node; }
    Rauchmelder.colored = colored;
    function more(node, id) { if (!id)
        return; node.dispatchEvent(new CustomEvent('hass-more-info', { detail: { entityId: id }, bubbles: true, composed: true })); }
    Rauchmelder.more = more;
})(Rauchmelder || (Rauchmelder = {}));
var Rauchmelder;
(function (Rauchmelder) {
    Rauchmelder.css = `
 :host{display:block;container-type:inline-size;font-family:var(--primary-font-family,system-ui,sans-serif);color:#eaf4fb;--cyan:#5cd5f0;--border:#294655;--muted:#b0c5d0}
 *{box-sizing:border-box} button,input,select{font:inherit} button{color:inherit;cursor:pointer} button:disabled{opacity:.42;cursor:not-allowed} button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--cyan);outline-offset:2px}
 .card{background:linear-gradient(140deg,#07121c,#081722 72%,#060f16);border:1px solid #173141;border-radius:15px;padding:14px;display:grid;gap:12px;min-width:0}
 h1,h2,h3,p{margin:0}h1{font-size:clamp(20px,3cqw,34px);letter-spacing:-.04em}h2{font-size:clamp(16px,2cqw,22px)}h3{font-size:16px}.muted,small{color:var(--muted);font-size:12px}.head{display:flex;align-items:center;gap:12px}.head svg{width:45px;flex:none}
 .panel,.tile,.action,.metric,.summary{background:linear-gradient(145deg,#142a36,#081923);border:1px solid var(--border);border-radius:12px}.summary{display:grid;grid-template-columns:2fr repeat(3,1fr);padding:12px;align-items:center;gap:10px}.summary>div:not(:first-child){border-left:1px solid var(--border);padding-left:12px}.summary strong{display:block;font-size:21px;line-height:1.25}.summary .main{color:var(--status)}
 .upper{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:stretch}.house{position:relative;aspect-ratio:1.95;background:#081923;border-radius:12px;overflow:hidden;isolation:isolate;min-width:0;align-self:start}.house-image{width:100%;height:100%;object-fit:fill;display:block}.house-empty{background:repeating-linear-gradient(0deg,#13232d 0,#13232d 1px,transparent 1px,transparent 25%),linear-gradient(145deg,#112631,#081721)}.house-hint{padding:8px 4px}
 .marker{position:absolute;transform:translate(-50%,-50%);display:grid;justify-items:center;gap:2px;max-width:38%;padding:0;border:0;background:none;color:var(--status);z-index:1}.marker svg{width:clamp(20px,4cqw,46px);filter:drop-shadow(0 0 5px var(--status)) drop-shadow(0 0 8px var(--status))}.marker span{border:1px solid var(--status);background:#081923ee;border-radius:20px;font-size:clamp(9px,1.3cqw,14px);white-space:nowrap;padding:3px 7px;color:#fff;max-width:100%;overflow:hidden;text-overflow:ellipsis}.marker[aria-pressed=true] span{box-shadow:0 0 8px var(--cyan);outline:1px solid var(--cyan)}.marker[data-status=offline] svg,.marker[data-status=unknown] svg{filter:grayscale(1);opacity:.7}.animated .marker:is([data-status=fire],[data-status=pre],[data-status=burglar],[data-status=test]) svg{animation:signal 1.5s ease-in-out infinite alternate}@keyframes signal{to{filter:drop-shadow(0 0 13px var(--status)) drop-shadow(0 0 15px var(--status))}}
 .detail{padding:13px;display:grid;gap:12px;align-content:start}.detail-top{display:grid;grid-template-columns:1fr 42%;gap:10px;align-items:center}.product{padding:16px 7px}.product svg{width:100%;max-height:150px;filter:drop-shadow(0 7px 14px #0008)}.state{color:var(--status);font-weight:700;font-size:clamp(16px,2cqw,24px)}.rows{display:grid;gap:4px}.datum{display:flex;justify-content:space-between;align-items:center;gap:8px;background:none;border:0;border-bottom:1px solid #28414c;padding:5px 0;text-align:left;font-size:12px;min-width:0}.datum span:last-child{overflow-wrap:anywhere;text-align:right}.metrics{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}.metric{padding:8px 3px;display:grid;justify-items:center;gap:6px;text-align:center;min-width:0}.metric small{font-size:clamp(9px,1.1cqw,12px);overflow-wrap:anywhere}.metric strong{font-size:clamp(12px,1.5cqw,18px);color:#eaf4fb;overflow-wrap:anywhere}.metric .glyph{color:var(--cyan);font-size:22px}.details-extra{display:grid;grid-template-columns:1fr 1fr;column-gap:12px}.details-extra summary{cursor:pointer;color:var(--cyan);grid-column:1/-1}.all,.alarm{padding:12px;display:grid;gap:10px}.section-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.section-head small{margin-right:auto}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,195px),1fr));gap:9px}.tile{text-align:left;padding:12px;display:grid;gap:7px;min-width:0}.tile[aria-pressed=true]{border-color:var(--cyan);box-shadow:0 0 8px #53c8e740}.tile-head{display:flex;gap:8px;align-items:center}.tile-head svg{width:32px;flex:none}.tile .state{font-size:16px}.tile .row{display:flex;justify-content:space-between;gap:5px;font-size:12px;color:var(--muted)}.tile-footer{border-top:1px solid var(--border);padding-top:7px;display:flex;gap:9px;flex-wrap:wrap;font-size:12px;color:var(--cyan)}.action{padding:9px 13px;color:var(--cyan)}.actions{display:flex;gap:7px;flex-wrap:wrap;align-items:center}.alarm{grid-template-columns:1fr auto;align-items:center}.alarm .note{grid-column:1/-1}.message{min-height:1em;font-size:12px;color:var(--muted)}.add{border:1px dashed var(--cyan);background:transparent;border-radius:12px;padding:10px;color:var(--cyan);min-height:68px}.pending{color:#f3d45d}
 @container(max-width:850px){.upper{grid-template-columns:1fr}.summary{grid-template-columns:1fr 1fr}.summary>div:nth-child(3){border-left:none;padding-left:0}.marker{max-width:45%}.marker svg{width:clamp(20px,6cqw,42px)}.marker span{font-size:clamp(9px,2cqw,13px)}.alarm{grid-template-columns:1fr}.metrics small{font-size:11px}.metric strong{font-size:15px}}
 @container(max-width:430px){.card{padding:8px;gap:8px}.metrics{grid-template-columns:repeat(3,minmax(0,1fr))}.summary strong{font-size:17px}.detail-top{grid-template-columns:1fr 32%}.details-extra{grid-template-columns:1fr}.tiles{grid-template-columns:1fr}.head svg{width:32px}}
 @media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
 `;
    Rauchmelder.editorCss = `:host{display:block;color:var(--primary-text-color,#eee);font-family:inherit}*{box-sizing:border-box}.form{display:grid;gap:14px}.field{display:grid;gap:5px;font-size:13px}input,select,button{font:inherit;color:inherit;background:var(--card-background-color,#263238);border:1px solid var(--divider-color,#78868e);padding:8px;border-radius:6px;min-width:0}input[type=checkbox]{width:auto}button{cursor:pointer}fieldset{border:1px solid var(--divider-color,#667);border-radius:8px;padding:12px;display:grid;gap:10px;min-width:0}.columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:10px}.tools{display:flex;gap:6px;flex-wrap:wrap}.hint{font-size:12px;color:var(--secondary-text-color,#aaa)}.preview{position:relative;aspect-ratio:1.95;background:#172b34;overflow:hidden;touch-action:none}.preview img{width:100%;height:100%;object-fit:fill}.pin{position:absolute;transform:translate(-50%,-50%);background:#164b58;color:white;touch-action:none;cursor:grab;white-space:nowrap;max-width:45%;overflow:hidden;text-overflow:ellipsis}.pin:active{cursor:grabbing}summary{cursor:pointer}`;
})(Rauchmelder || (Rauchmelder = {}));
var Rauchmelder;
(function (Rauchmelder) {
    class Editor extends HTMLElement {
        c = Rauchmelder.normalize({});
        _h;
        root = this.attachShadow({ mode: 'open' });
        mobile = false;
        setConfig(c) { this.c = Rauchmelder.normalize(c); this.draw(); }
        set hass(h) { const first = !this._h; this._h = h; if (first)
            this.draw(); }
        connectedCallback() { this.draw(); }
        save(redraw = true) { this.dispatchEvent(new CustomEvent('config-changed', { detail: { config: structuredClone(this.c) }, bubbles: true, composed: true })); if (redraw)
            this.draw(); }
        field(label, value, change, type = 'text') { const w = Rauchmelder.el('label', 'field'); w.append(Rauchmelder.el('span', '', label)); const i = Rauchmelder.el('input'); i.type = type; i.value = value; i.addEventListener('change', () => change(i.value)); w.append(i); return w; }
        check(label, value, change) { const w = Rauchmelder.el('label'); const i = Rauchmelder.el('input'); i.type = 'checkbox'; i.checked = value; i.addEventListener('change', () => change(i.checked)); w.append(i, document.createTextNode(' ' + label)); return w; }
        selectField(label, value, filter, change) { const w = Rauchmelder.el('label', 'field'); w.append(Rauchmelder.el('span', '', label)); const s = Rauchmelder.el('select'); const empty = Rauchmelder.el('option', '', 'Nicht zugeordnet'); empty.value = ''; s.append(empty); const ids = new Set(Object.keys(this._h?.states || {}).filter(filter)); if (value)
            ids.add(value); for (const id of [...ids].sort()) {
            const o = Rauchmelder.el('option', '', id);
            o.value = id;
            s.append(o);
        } s.value = value; s.addEventListener('change', () => change(s.value)); w.append(s); return w; }
        draw() {
            this.root.replaceChildren();
            const style = Rauchmelder.el('style');
            style.textContent = Rauchmelder.editorCss;
            const form = Rauchmelder.el('div', 'form');
            this.root.append(style, form);
            form.append(this.field('Titel', this.c.title, v => { this.c.title = v; this.save(false); }), this.field('Lokales Hausbild (z. B. /local/house.webp)', this.c.house_image, v => { this.c.house_image = Rauchmelder.localImage(v); this.save(); }), Rauchmelder.el('div', 'hint', 'Nur lokale Bildpfade. /local/ ist nicht automatisch zugriffsgeschützt. Keine privaten Bilder veröffentlichen.'), this.check('Statusanimationen', this.c.animations, v => { this.c.animations = v; this.save(false); }), this.check('Manuelle Sirenensteuerung erlauben (standardmäßig aus)', this.c.controls, v => { this.c.controls = v; this.save(false); }), this.field('Batteriewarnung (%)', String(this.c.battery_warning), v => { this.c = Rauchmelder.normalize({ ...this.c, battery_warning: Number(v) }); this.save(); }, 'number'), this.field('Maximalalter letzter Meldung (Minuten; 0 = aus)', String(this.c.max_age_minutes), v => { this.c = Rauchmelder.normalize({ ...this.c, max_age_minutes: Number(v) }); this.save(); }, 'number'), this.selectField('Alarmanlage (optional, nur Anzeige)', this.c.alarm_panel || '', id => Rauchmelder.entityId(id, 'alarm_control_panel'), v => { this.c.alarm_panel = v || undefined; this.save(false); }));
            const p = Rauchmelder.el('div', 'preview');
            if (this.c.house_image) {
                const img = Rauchmelder.el('img');
                img.referrerPolicy = 'no-referrer';
                img.src = this.c.house_image;
                img.alt = 'Positionen der Rauchmelder';
                img.addEventListener('load', () => { if (img.naturalWidth && img.naturalHeight)
                    p.style.aspectRatio = img.naturalWidth + ' / ' + img.naturalHeight; });
                p.append(img);
            }
            const mobile = this.mobile;
            form.append(Rauchmelder.button(mobile ? 'Positionen: Mobil (wechseln)' : 'Positionen: Desktop (wechseln)', () => { this.mobile = !mobile; this.draw(); }), p);
            for (const d of this.c.devices) {
                const pin = Rauchmelder.button(d.name, () => { }, 'pin');
                pin.style.left = (mobile ? d.mobile_x ?? d.x : d.x) + '%';
                pin.style.top = (mobile ? d.mobile_y ?? d.y : d.y) + '%';
                pin.addEventListener('pointerdown', e => { e.preventDefault(); pin.setPointerCapture(e.pointerId); });
                pin.addEventListener('pointermove', e => { if (!pin.hasPointerCapture(e.pointerId))
                    return; const r = p.getBoundingClientRect(); const x = Math.max(0, Math.min(100, (e.clientX - r.left) / r.width * 100)), y = Math.max(0, Math.min(100, (e.clientY - r.top) / r.height * 100)); pin.style.left = x + '%'; pin.style.top = y + '%'; });
                pin.addEventListener('pointerup', e => { if (!pin.hasPointerCapture(e.pointerId))
                    return; pin.releasePointerCapture(e.pointerId); const x = Number.parseFloat(pin.style.left), y = Number.parseFloat(pin.style.top); if (mobile) {
                    d.mobile_x = x;
                    d.mobile_y = y;
                }
                else {
                    d.x = x;
                    d.y = y;
                } this.save(); });
                p.append(pin);
            }
            this.c.devices.forEach((d, index) => { const f = Rauchmelder.el('fieldset'); f.append(Rauchmelder.el('legend', '', d.name)); const tools = Rauchmelder.el('div', 'tools'); tools.append(Rauchmelder.button('↑', () => { [this.c.devices[index - 1], this.c.devices[index]] = [d, this.c.devices[index - 1]]; this.save(); }, '', index === 0), Rauchmelder.button('↓', () => { [this.c.devices[index + 1], this.c.devices[index]] = [d, this.c.devices[index + 1]]; this.save(); }, '', index === this.c.devices.length - 1), Rauchmelder.button('Entfernen', () => { this.c.devices.splice(index, 1); this.save(); })); f.append(tools, this.field('Raum / Name', d.name, v => { d.name = v; this.save(); }), this.selectField('Rauch-Entität (passende Entitäten vorschlagen)', d.entities.smoke || '', id => Rauchmelder.entityId(id, 'binary_sensor'), v => { if (v) {
                const s = Rauchmelder.suggest(this._h, v);
                d.entities = s;
            }
            else
                d.entities = {}; this.save(); })); const grid = Rauchmelder.el('div', 'columns'); for (const key of Object.keys(Rauchmelder.fields)) {
                if (key === 'smoke')
                    continue;
                grid.append(this.selectField(Rauchmelder.fields[key], d.entities[key] || '', id => Rauchmelder.entityId(id, Rauchmelder.domain(key)), v => { if (v)
                    d.entities[key] = v;
                else
                    delete d.entities[key]; this.save(false); }));
            } grid.append(this.selectField('Verfügbarkeit (optional; on = verfügbar)', d.availability || '', id => Rauchmelder.entityId(id, 'binary_sensor'), v => { d.availability = v || undefined; this.save(false); })); f.append(grid); const pos = Rauchmelder.el('div', 'columns'); for (const axis of ['x', 'y', 'mobile_x', 'mobile_y'])
                pos.append(this.field(axis + ' (%)', String(d[axis] ?? 50), v => { d[axis] = Math.max(0, Math.min(100, Number(v) || 0)); this.save(); }, 'number')); f.append(pos); form.append(f); });
            form.append(Rauchmelder.button('+ Rauchmelder hinzufügen', () => { this.c.devices.push({ id: Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join(''), name: 'Rauchmelder', x: 50, y: 50, entities: {} }); this.save(); }));
        }
    }
    Rauchmelder.Editor = Editor;
})(Rauchmelder || (Rauchmelder = {}));
var Rauchmelder;
(function (Rauchmelder) {
    class Card extends HTMLElement {
        c = Rauchmelder.normalize({});
        _h;
        root = this.attachShadow({ mode: 'open' });
        selected = '';
        fingerprint = '';
        timer;
        busy = false;
        message = '';
        expanded = false;
        resize;
        mobile = false;
        static getConfigElement() { return document.createElement('rauchmelder-card-editor'); }
        static getStubConfig() { return { type: 'custom:rauchmelder-card', title: 'Rauchmelder-Zentrale', devices: [] }; }
        getCardSize() { return 10; }
        setConfig(raw) { this.c = Rauchmelder.normalize(raw); if (!this.c.devices.some(d => d.id === this.selected))
            this.selected = this.c.devices[0]?.id || ''; this.fingerprint = ''; this.draw(); }
        set hass(h) { this._h = h; this.refresh(); }
        connectedCallback() { this.draw(); this.timer = setInterval(() => this.refresh(), 30000); this.resize = new ResizeObserver(([entry]) => { const m = entry.contentRect.width <= 850; if (m !== this.mobile) {
            this.mobile = m;
            this.draw();
        } }); this.resize.observe(this); }
        disconnectedCallback() { if (this.timer)
            clearInterval(this.timer); this.timer = undefined; this.resize?.disconnect(); }
        refresh() {
            if (!this.isConnected)
                return;
            const ids = this.c.devices.flatMap(device => [...Object.values(device.entities), device.availability].filter((id) => !!id)).concat(this.c.alarm_panel || []);
            const entities = ids.map(id => {
                const state = this._h?.states[id];
                return [id, state?.state, state?.attributes.unit_of_measurement,
                    state?.attributes.options, this._h?.entities?.[id]?.device_id];
            });
            const canStop = this.c.controls && this.c.devices.map(device => Boolean(Rauchmelder.command(this._h, device, this.c, 'stop')));
            const fingerprint = JSON.stringify([entities, Rauchmelder.summary(this._h, this.c).states, canStop]);
            if (fingerprint !== this.fingerprint) {
                this.fingerprint = fingerprint;
                this.draw();
            }
        }
        choose(d) { this.selected = d.id; this.draw(); this.root.querySelector('.tile[aria-pressed=true]')?.focus({ preventScroll: true }); }
        datum(d, f) { const row = Rauchmelder.button('', () => Rauchmelder.more(this, d.entities[f]), 'datum', !d.entities[f]); row.append(Rauchmelder.el('span', 'muted', Rauchmelder.fields[f]), Rauchmelder.el('span', '', Rauchmelder.display(Rauchmelder.get(this._h, d, f), f))); return row; }
        metric(d, f, glyph) { const b = Rauchmelder.button('', () => Rauchmelder.more(this, d.entities[f]), 'metric', !d.entities[f]); b.append(Rauchmelder.el('span', 'glyph', glyph), Rauchmelder.el('small', '', Rauchmelder.fields[f]), Rauchmelder.el('strong', '', Rauchmelder.display(Rauchmelder.get(this._h, d, f), f))); return b; }
        async act(targets, action) {
            if (this.busy || !targets.length)
                return;
            const config = this.c;
            const label = {
                burglar: 'Einbruchalarm auslösen (laut)',
                self_test: 'Selbsttest starten (laut möglich)',
                stop: 'Einbruchalarm stoppen'
            }[action];
            if (!targets.every(device => Rauchmelder.command(this._h, device, config, action)))
                return;
            if (!window.confirm(`${label} für ${targets.length} Gerät(e)?`))
                return;
            this.busy = true;
            this.message = 'Befehl wird übermittelt …';
            this.draw();
            let sent = 0;
            try {
                for (const device of targets) {
                    if (!this.isConnected || this.c !== config)
                        throw new Error('card changed');
                    const hass = this._h;
                    const cmd = Rauchmelder.command(hass, device, config, action);
                    if (!cmd || !hass)
                        throw new Error('state changed');
                    await hass.callService(cmd.domain, cmd.service, cmd.data);
                    sent++;
                }
                this.message = `${sent} Befehl(e) übermittelt. Gerätestatus zur Bestätigung prüfen.`;
            }
            catch {
                this.message = `Aktion abgebrochen oder fehlgeschlagen. ${sent} Befehl(e) übermittelt. Gerätestatus prüfen.`;
            }
            finally {
                this.busy = false;
                this.draw();
            }
        }
        action(d, a, label) { return Rauchmelder.button(label, () => void this.act(d, a), 'action', this.busy || !d.length || !d.every(x => !!Rauchmelder.command(this._h, x, this.c, a))); }
        draw() {
            const active = this.root.activeElement;
            const focusKey = active?.dataset.focus;
            this.root.replaceChildren();
            const style = Rauchmelder.el('style');
            style.textContent = Rauchmelder.css;
            const card = Rauchmelder.el('div', 'card' + (this.c.animations ? ' animated' : ''));
            this.root.append(style, card);
            const head = Rauchmelder.el('div', 'head');
            const titles = Rauchmelder.el('div');
            titles.append(Rauchmelder.el('h1', '', this.c.title), Rauchmelder.el('p', 'muted', 'Rauchwarnung, Luftqualität & Raumklima'));
            head.append(Rauchmelder.detector(), titles);
            card.append(head);
            const sum = Rauchmelder.summary(this._h, this.c);
            const bar = Rauchmelder.colored(Rauchmelder.el('div', 'summary'), sum.worst);
            bar.setAttribute('role', 'status');
            const a = Rauchmelder.el('div');
            a.append(Rauchmelder.el('strong', 'main', !this.c.devices.length ? 'Keine Melder eingerichtet' : sum.worst === 'ok' ? 'Kein Rauch gemeldet' : Rauchmelder.stateText(sum.worst)), Rauchmelder.el('small', '', 'Status laut Home Assistant · kein Schutzversprechen'));
            bar.append(a);
            for (const [v, l] of [[`${sum.normal} / ${this.c.devices.length}`, 'Normalbetrieb'], [String(sum.alarms), 'Alarme / Voralarme'], [`${sum.offline} / ${sum.batteries}`, 'Unbekannt / Batteriewarnungen']]) {
                const x = Rauchmelder.el('div');
                x.append(Rauchmelder.el('strong', '', v), Rauchmelder.el('small', '', l));
                bar.append(x);
            }
            card.append(bar);
            const upper = Rauchmelder.el('div', 'upper');
            const { area, stage } = Rauchmelder.house(this.c);
            this.c.devices.forEach((d, i) => { const b = Rauchmelder.colored(Rauchmelder.button('', () => this.choose(d), 'marker'), sum.states[i]); b.setAttribute('aria-label', `${d.name}: ${Rauchmelder.stateText(sum.states[i])}`); b.setAttribute('aria-pressed', String(this.selected === d.id)); b.style.left = (this.mobile ? d.mobile_x ?? d.x : d.x) + '%'; b.style.top = (this.mobile ? d.mobile_y ?? d.y : d.y) + '%'; b.dataset.focus = 'marker-' + d.id; b.append(Rauchmelder.detector(), Rauchmelder.el('span', '', d.name)); stage.append(b); });
            upper.append(area);
            const d = this.c.devices.find(x => x.id === this.selected);
            const detail = Rauchmelder.el('section', 'panel detail');
            if (d) {
                const st = Rauchmelder.status(this._h, d, this.c);
                Rauchmelder.colored(detail, st);
                const top = Rauchmelder.el('div', 'detail-top');
                const left = Rauchmelder.el('div', 'rows');
                left.append(Rauchmelder.el('h2', '', d.name), Rauchmelder.el('p', 'muted', 'Rauchwarnmelder'), Rauchmelder.el('div', 'state', Rauchmelder.stateText(st)), this.datum(d, 'siren_state'), ...['battery', 'linkquality', 'last_seen'].map(f => this.datum(d, f)));
                const prod = Rauchmelder.el('div', 'product');
                prod.append(Rauchmelder.detector());
                top.append(left, prod);
                detail.append(top);
                const metrics = Rauchmelder.el('div', 'metrics');
                for (const [f, g] of [['temperature', '♨'], ['humidity', '◈'], ['aqi', '≋'], ['eco2', 'CO₂'], ['illuminance', '☼']])
                    metrics.append(this.metric(d, f, g));
                detail.append(metrics);
                const extra = Rauchmelder.el('details');
                extra.open = this.expanded;
                extra.addEventListener('toggle', () => { this.expanded = extra.open; });
                const label = Rauchmelder.el('summary', '', 'Weitere Entitäten & Einstellungen');
                extra.append(label);
                const grid = Rauchmelder.el('div', 'details-extra');
                for (const f of ['smoke', 'alarm', 'sensitivity', 'heartbeat', 'pre_alarm', 'self_test'])
                    grid.append(this.datum(d, f));
                extra.append(grid);
                detail.append(extra);
                const actions = Rauchmelder.el('div', 'actions');
                actions.append(this.action([d], 'self_test', 'Selbsttest'), this.action([d], 'burglar', 'Einbruchalarm'), this.action([d], 'stop', 'Einbruchalarm stoppen'));
                detail.append(actions);
            }
            else
                detail.append(Rauchmelder.el('h2', '', 'Rauchmelder hinzufügen'), Rauchmelder.el('p', 'muted', 'Im Karteneditor Geräte und Entitäten zuordnen. Es werden keine Demowerte angezeigt.'));
            upper.append(detail);
            card.append(upper);
            const all = Rauchmelder.el('section', 'panel all');
            const sh = Rauchmelder.el('div', 'section-head');
            sh.append(Rauchmelder.el('h2', '', 'Alle Rauchmelder'), Rauchmelder.el('small', '', `${this.c.devices.length} Melder`));
            all.append(sh);
            const tiles = Rauchmelder.el('div', 'tiles');
            this.c.devices.forEach((device, i) => { const tile = Rauchmelder.colored(Rauchmelder.button('', () => this.choose(device), 'tile'), sum.states[i]); tile.dataset.focus = 'tile-' + device.id; tile.setAttribute('aria-pressed', String(device.id === this.selected)); const th = Rauchmelder.el('div', 'tile-head'); th.append(Rauchmelder.detector(), Rauchmelder.el('h3', '', device.name)); tile.append(th, Rauchmelder.el('div', 'state', Rauchmelder.stateText(sum.states[i]))); for (const f of ['battery', 'linkquality', 'last_seen']) {
                const r = Rauchmelder.el('div', 'row');
                r.append(Rauchmelder.el('span', '', Rauchmelder.fields[f]), Rauchmelder.el('span', '', Rauchmelder.display(Rauchmelder.get(this._h, device, f), f)));
                tile.append(r);
            } const foot = Rauchmelder.el('div', 'tile-footer'); for (const f of ['temperature', 'humidity', 'aqi'])
                foot.append(Rauchmelder.el('span', '', Rauchmelder.display(Rauchmelder.get(this._h, device, f), f))); tile.append(foot); tiles.append(tile); });
            tiles.append(Rauchmelder.el('div', 'add', '＋ Weitere Rauchmelder im Karteneditor hinzufügen'));
            all.append(tiles);
            card.append(all);
            const alarm = Rauchmelder.el('section', 'panel alarm');
            const text = Rauchmelder.el('div');
            text.append(Rauchmelder.el('h2', '', 'Alarm & Sirene'), Rauchmelder.el('p', 'muted', this.c.alarm_panel ? `Alarmanlage: ${this._h?.states[this.c.alarm_panel]?.state || '—'}` : this.c.controls ? 'Manuelle Befehle aktiviert' : 'Manuelle Steuerung deaktiviert'));
            const actions = Rauchmelder.el('div', 'actions');
            actions.append(this.action(this.c.devices, 'self_test', 'Alle Selbsttests'), this.action(this.c.devices, 'burglar', 'Alle Einbruchalarme'), this.action(this.c.devices, 'stop', 'Einbruchalarme stoppen'));
            alarm.append(text, actions, Rauchmelder.el('p', 'muted note', 'Nur Zusatzfunktionen. Die lokale Rauchwarnung ist unabhängig von der Karte.'), Rauchmelder.el('div', 'message note', this.message));
            card.append(alarm);
            if (focusKey) {
                for (const e of this.root.querySelectorAll('[data-focus]'))
                    if (e.dataset.focus === focusKey)
                        e.focus({ preventScroll: true });
            }
        }
    }
    Rauchmelder.Card = Card;
})(Rauchmelder || (Rauchmelder = {}));
if (!customElements.get('rauchmelder-card-editor'))
    customElements.define('rauchmelder-card-editor', Rauchmelder.Editor);
if (!customElements.get('rauchmelder-card'))
    customElements.define('rauchmelder-card', Rauchmelder.Card);
const registry = window;
registry.customCards ??= [];
if (!registry.customCards.some(x => x.type === 'rauchmelder-card'))
    registry.customCards.push({ type: 'rauchmelder-card', name: 'Rauchmelder Card', description: 'Lokale Rauchmelder-Übersicht mit Hausgrafik und Gerätestatus' });
