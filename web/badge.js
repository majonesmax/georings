// <georing-badge ring="aviation" site="your-slug"></georing-badge>
// Optional: position="bottom-right|bottom-left|top-right|top-left|inline"  theme="dark|light"
// A tiny station sign: plain links to static hop pages, no network calls.
const BASE = new URL('./', import.meta.url).href;
const LINES = /*LINES*/{};

const CSS = `
:host { all: initial; }
nav { display: inline-flex; align-items: stretch; height: 30px; border-radius: 7px; overflow: hidden;
  font: 700 11px/1 "Overpass", ui-sans-serif, system-ui, -apple-system, sans-serif; letter-spacing: .02em;
  border-top: 3px solid var(--c); box-shadow: 0 4px 14px -4px rgba(0,0,0,.4); opacity: .9; transition: opacity .2s; }
nav:hover, nav:focus-within { opacity: 1; }
nav.dark { background: #1b1d22; color: #fff; }
nav.light { background: #fbf8f1; color: #1b1d22; box-shadow: 0 0 0 1px rgba(0,0,0,.12), 0 4px 14px -6px rgba(0,0,0,.3); }
nav.fixed { position: fixed; z-index: 2147483000; }
nav.bottom-right { right: 12px; bottom: 12px; } nav.bottom-left { left: 12px; bottom: 12px; }
nav.top-right { right: 12px; top: 12px; } nav.top-left { left: 12px; top: 12px; }
a { color: inherit; text-decoration: none; display: flex; align-items: center; }
a:hover { background: rgba(127,127,127,.18); }
a:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
.arr { padding: 0 9px; font-size: 12px; }
.mid { gap: 7px; padding: 0 10px; border-left: 1px solid rgba(127,127,127,.3); border-right: 1px solid rgba(127,127,127,.3); white-space: nowrap; }
.mid i { width: 11px; height: 11px; border-radius: 50%; background: #fff; box-shadow: inset 0 0 0 3px var(--c); }
.mid span { opacity: .6; font-weight: 600; }
`;

const clean = (v) => (v || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
const escText = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

class GeoringBadge extends HTMLElement {
  static observedAttributes = ['ring', 'site', 'position', 'theme'];
  connectedCallback() { this.render(); }
  attributeChangedCallback() { if (this.isConnected) this.render(); }
  render() {
    const ring = clean(this.getAttribute('ring'));
    const site = clean(this.getAttribute('site'));
    const pos = ['bottom-right', 'bottom-left', 'top-right', 'top-left', 'inline'].includes(this.getAttribute('position'))
      ? this.getAttribute('position') : 'bottom-right';
    const theme = this.getAttribute('theme') === 'light' ? 'light' : 'dark';
    const [name, color] = LINES[ring] || [ring, '#888'];
    const label = /loop/i.test(name) ? name : `${name} Line`;
    const root = this.shadowRoot || this.attachShadow({ mode: 'open' });
    const at = (p) => `${BASE}r/${ring}/${site}/${p}`;
    root.innerHTML = `<style>${CSS}</style>
<nav class="${theme} ${pos} ${pos === 'inline' ? '' : 'fixed'}" style="--c:${/^#[0-9a-f]{3,8}$/i.test(color) ? color : '#888'}" aria-label="georings ${escText(label)}">
  <a class="arr" href="${at('prev/')}" target="_top" title="Previous stop on the ${escText(label)}" aria-label="Previous stop">◀</a>
  <a class="mid" href="${at('')}" target="_top" title="See this line on the georings map"><i></i>${escText(label)}<span>georings</span></a>
  <a class="arr" href="${at('next/')}" target="_top" title="Next stop on the ${escText(label)}" aria-label="Next stop">▶</a>
</nav>`;
  }
}

if (!customElements.get('georing-badge')) customElements.define('georing-badge', GeoringBadge);
