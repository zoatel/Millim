// A stand-in for Scriptable, the iPhone app that runs the widget: it runs the real script (public/widget.template.js) in Node and
// keeps what it drew. Used by the tests and by scripts/widget_preview.ts. It's stricter than the real one: a name Scriptable
// doesn't have, a missing colour or a number that isn't one stops the script, where the iPhone would draw something odd.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Tone { light: [string, number]; dark: [string, number] }   // colour and opacity
export type Item = { kind: 'text'; text: string; font: { size: number; weight: string }; textColor: Tone; lineLimit: number; minimumScaleFactor: number }
  | { kind: 'image'; image: { symbol?: string; ops?: any[] }; imageSize: { width: number; height: number }; tintColor: Tone | null }
  | { kind: 'spacer'; length: number | null } | Stack;
export interface Stack { kind: 'stack'; items: Item[]; axis: 'h' | 'v'; align: 'top' | 'center' | 'bottom'; spacing: number; padding: number[]; size: { width: number; height: number }; cornerRadius: number; backgroundColor: Tone | null; url: string | null }
export interface Drawn extends Stack { refreshAfterDate: Date | null }

const strict = <T extends object>(name: string, o: T): any => new Proxy(o, {
  get(t, k) { if (typeof k === 'symbol' || k === 'then' || k === 'toJSON' || k in t) return (t as any)[k]; throw new TypeError(`Scriptable has no ${name}.${k}`); },
  set(t, k, v) { if (!(k in t)) throw new TypeError(`Scriptable has no ${name}.${String(k)}`); if (v === undefined || (typeof v === 'number' && !Number.isFinite(v))) throw new TypeError(`${name}.${String(k)} = ${v}`); (t as any)[k] = v; return true; },
});
const number = (...xs: unknown[]) => { for (const x of xs) if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`not a number: ${x}`); };
const SYMBOLS = new Set(('fork.knife takeoutbag.and.cup.and.straw cart car bag tshirt repeat iphone film shippingbox building.columns creditcard banknote arrow.up.right arrow.down.left person.2 house ' +
  'chart.line.uptrend.xyaxis briefcase tag heart cross.case wallet.pass arrow.left.arrow.right percent').split(' '));

export interface Phone {
  /** What the server answers, or an error to throw when there's no connection. */
  net(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }>;
  keychain?: Map<string, string>; files?: Map<string, { text: string; at: Date }>;
  screen?: [number, number]; pad?: boolean;
  /** In the app: which button of each question is pressed (its words), and what is typed or copied. */
  taps?: string[]; typed?: string; copied?: string;
}
export interface Result { widget: Drawn | null; shown: Drawn | null; asked: string[] }

/** Runs the script as the iPhone does. `family`: the size of the widget; none: inside the Scriptable app. */
export async function runWidget(phone: Phone, family?: string, code = widgetCode()): Promise<Result> {
  const keys = phone.keychain ?? new Map(), files = phone.files ?? new Map(), taps = [...phone.taps ?? []], out: Result = { widget: null, shown: null, asked: [] };

  class Color {
    static dynamic(l: any, d: any) { return { light: l.light, dark: d.light }; }
    static white() { return new Color('#ffffff'); }
    static black() { return new Color('#000000'); }
    light: [string, number]; dark: [string, number];
    constructor(hex: string, alpha = 1) { if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new TypeError(`not a colour: ${hex}`); number(alpha); this.light = this.dark = [hex, alpha]; }
  }
  const font = (weight: string) => (size: number) => { number(size); return { size, weight }; };
  const Font = strict('Font', { systemFont: font('regular'), mediumSystemFont: font('medium'), semiboldSystemFont: font('semibold'), boldSystemFont: font('bold'), mediumRoundedSystemFont: font('medium rounded'), semiboldRoundedSystemFont: font('semibold rounded') });
  class Size { width: number; height: number; constructor(w: number, h: number) { number(w, h); this.width = w; this.height = h; } }
  class Point { x: number; y: number; constructor(x: number, y: number) { number(x, y); this.x = x; this.y = y; } }
  class Rect { x: number; y: number; width: number; height: number; constructor(x: number, y: number, w: number, h: number) { number(x, y, w, h); this.x = x; this.y = y; this.width = w; this.height = h; } }
  class Path { points: Point[] = []; move(p: Point) { this.points.push(p); } addLine(p: Point) { this.points.push(p); } }
  const DrawContext = function () {
    const ops: any[] = [], pen: any = { font: null, text: null, align: 'left', stroke: null, width: 1, path: null };
    return strict('DrawContext', { size: new Size(100, 100), opaque: true, respectScreenScale: false,
      addPath(p: Path) { pen.path = p; }, setStrokeColor(c: Color) { pen.stroke = c; }, setLineWidth(n: number) { number(n); pen.width = n; },
      strokePath() { ops.push({ line: pen.path.points, color: pen.stroke, width: pen.width }); },
      setFont(f: unknown) { pen.font = f; }, setTextColor(c: Color) { pen.text = c; }, setTextAlignedCenter() { pen.align = 'center'; },
      drawTextInRect(text: string, rect: Rect) { if (typeof text !== 'string') throw new TypeError('not a text'); ops.push({ text, rect, font: pen.font, color: pen.text, align: pen.align }); },
      getImage: () => ({ ops }) });
  };
  const stack = (extra: object = {}, name = 'WidgetStack'): any => {
    const me = strict(name, { kind: 'stack', items: [] as unknown[], axis: name === 'WidgetStack' ? 'h' : 'v', align: 'top', spacing: 0, padding: [0, 0, 0, 0], size: new Size(0, 0), cornerRadius: 0, backgroundColor: null, url: null,
      layoutHorizontally() { me.axis = 'h'; }, layoutVertically() { me.axis = 'v'; }, topAlignContent() { me.align = 'top'; }, centerAlignContent() { me.align = 'center'; }, bottomAlignContent() { me.align = 'bottom'; },
      setPadding(...p: number[]) { number(...p); if (p.length !== 4) throw new TypeError('setPadding takes four numbers'); me.padding = p; },
      addText(text: string) { if (typeof text !== 'string') throw new TypeError(`addText(${text})`); const t = strict('WidgetText', { kind: 'text', text, font: font('regular')(17), textColor: Color.black(), lineLimit: 0, minimumScaleFactor: 1, textOpacity: 1, url: null, centerAlignText() {}, rightAlignText() {} }); me.items.push(t); return t; },
      addImage(image: unknown) { const i = strict('WidgetImage', { kind: 'image', image, imageSize: null, tintColor: null, cornerRadius: 0, url: null, centerAlignImage() {} }); me.items.push(i); return i; },
      addSpacer(length?: number) { if (length !== undefined) number(length); me.items.push({ kind: 'spacer', length: length ?? null }); },
      addStack() { const s = stack(); me.items.push(s); return s; }, ...extra });
    return me;
  };
  const ListWidget = function () {
    const show = async () => { out.shown = me; }, me = stack({ refreshAfterDate: null, addAccessoryWidgetBackground: false, presentSmall: show, presentMedium: show, presentLarge: show, presentExtraLarge: show, presentAccessoryInline: show, presentAccessoryCircular: show, presentAccessoryRectangular: show }, 'ListWidget');
    return me;
  };
  const Alert = function () {
    const buttons: string[] = [], me = strict('Alert', { title: '', message: '', addAction(s: string) { buttons.push(s); }, addDestructiveAction(s: string) { buttons.push(s); }, addCancelAction(s: string) { cancel = s; }, addTextField() {}, textFieldValue: () => phone.typed ?? null,
      async presentAlert() { return ask(); }, async presentSheet() { return ask(); } });
    let cancel = '';
    const ask = () => {
      if (family) throw new Error('a widget can’t ask anything');
      out.asked.push(`${me.title}${me.message ? `: ${me.message}` : ''}`);
      const tap = taps.shift(); if (tap === undefined) throw new Error(`nobody answered “${me.title}”`);
      if (tap === cancel) return -1;
      if (!buttons.includes(tap)) throw new Error(`“${me.title}” has no button “${tap}”, only ${buttons.join(', ')}`);
      return buttons.indexOf(tap);
    };
    return me;
  };
  const Request = function (url: string) {
    const go = async () => { if (!/^https?:\/\/[^/]/.test(url)) throw new Error('unsupported URL'); const r = await phone.net(url, me.headers); me.response = { statusCode: r.status, url, headers: {} }; return r.body; };
    const me = strict('Request', { url, method: 'GET', headers: {}, body: null, timeoutInterval: 60, response: null, load: go, loadString: go, loadJSON: async () => JSON.parse(await go()) });
    return me;
  };
  const Keychain = strict('Keychain', { contains: (k: string) => keys.has(k), get(k: string) { if (!keys.has(k)) throw new Error(`no value for ${k}`); return keys.get(k); }, set(k: string, v: string) { if (typeof v !== 'string') throw new TypeError('not a text'); keys.set(k, v); }, remove(k: string) { keys.delete(k); } });
  const local = strict('FileManager', { documentsDirectory: () => '/documents', joinPath: (a: string, b: string) => `${a}/${b}`, fileExists: (p: string) => files.has(p), modificationDate: (p: string) => files.get(p)?.at ?? null,
    readString(p: string) { if (!files.has(p)) throw new Error('no such file'); return files.get(p)!.text; }, writeString(p: string, text: string) { files.set(p, { text, at: new Date() }); }, remove(p: string) { files.delete(p); } });
  const [width, height] = phone.screen ?? [393, 852];

  const given: Record<string, unknown> = {
    Color, Font, Size, Point, Rect, Path, DrawContext, ListWidget, Alert, Request, Keychain, FileManager: { local: () => local },
    SFSymbol: { named: (n: string) => (SYMBOLS.has(n) ? { applyFont() {}, image: { symbol: n } } : null) },
    Pasteboard: { pasteString: () => phone.copied ?? null }, Device: strict('Device', { screenSize: () => new Size(width, height), isPad: () => !!phone.pad, isPhone: () => !phone.pad }),
    URLScheme: strict('URLScheme', { forRunningScript: () => 'scriptable:///run/Millim' }),
    Script: strict('Script', { setWidget(w: Drawn) { out.widget = w; }, complete() {}, name: () => 'Millim' }),
    config: strict('config', { runsInWidget: !!family, runsInApp: !family, runsInAccessoryWidget: !!family?.startsWith('accessory'), widgetFamily: family ?? null }), args: strict('args', { widgetParameter: null }),
    console: { log() {}, warn() {}, error() {} },
    // in Node, but not in Scriptable
    fetch: undefined, setTimeout: undefined, setInterval: undefined, URL: undefined, process: undefined, Buffer: undefined, performance: undefined, structuredClone: undefined, crypto: undefined,
  };
  const Script = Object.getPrototypeOf(async () => {}).constructor;
  await new Script(...Object.keys(given), code)(...Object.values(given));
  return out;
}

/** The script as the Worker serves it: with the server's own address in it. */
export const widgetCode = (server = 'https://millim.test', file = join(import.meta.dirname, '../public/widget.template.js')) => readFileSync(file, 'utf8').replace("'__MILLIM_SERVER__'", JSON.stringify(server));
/** Every text in a widget, in the order it's drawn, without the invisible marks around names. */
export function words(w: Item | Drawn | null): string[] {
  if (!w) return [];
  const all = w.kind === 'stack' ? w.items.flatMap(words) : w.kind === 'text' ? [w.text] : w.kind === 'image' ? (w.image.ops ?? []).filter(o => o.text).map(o => o.text) : [];
  return all.map(t => t.replace(/[\u2066-\u2069]/g, ''));
}
