import type { NetworkRequest, NetworkResponse } from '../shared/network';

// The requests of the plugins to other sites. Their page cannot make them, so that each one is asked for.

/** What is waiting to be read: with more, the site has to wait too. */
const MOST = 8 * 1024 * 1024;
const REDIRECTS = 5;

const isLocal = ({ hostname }: URL) => /^(localhost|.*\.localhost|.*\.local|127(\.\d+){3}|0\.0\.0\.0|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|169\.254(\.\d+){2}|\[.*\])$/i.test(hostname) || !hostname.includes('.');

/** Where it connects, or why it cannot. */
export function siteOf(address: string): URL {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (!url || !['http:', 'https:'].includes(url.protocol)) throw new Error('A plugin can only connect to http and https addresses.');
  if (url.username || url.password) throw new Error('A plugin cannot connect to an address with a password in it.');
  return url;
}

/** Whether a site that is allowed may send a request on to another one, that nobody was asked about. */
export const mayFollow = (from: URL, to: URL, method: string): boolean =>
  to.origin === from.origin || (['GET', 'HEAD'].includes(method) && to.protocol === 'https:' && !isLocal(to));

interface Open { controller: AbortController; read(): Promise<Uint8Array | undefined> }

/** The requests of one tab. `allow` asks the user, if it has to. */
export class Connections {
  private readonly all = new Map<number, Open>();

  constructor(private readonly allow: (plugin: string, site: URL) => Promise<boolean>) {}

  async open({ plugin, url: address, method, headers, body }: NetworkRequest, id: number): Promise<NetworkResponse> {
    const controller = new AbortController();
    this.all.set(id, { controller, read: async () => undefined });
    try {
      let url = siteOf(address);
      if (!(await this.allow(plugin, url))) throw new Error(`This plugin was not allowed to connect to ${url.host}. To be asked again, load it again from "Flamapy: Manage Plugins".`);
      if (controller.signal.aborted) throw stopped();
      const sent = new Headers(headers);
      for (let left = REDIRECTS; ; left--) {
        const response = await fetch(url, { method, headers: sent, body: body && Buffer.from(body), redirect: 'manual', signal: controller.signal })
          .catch((error: Error & { cause?: Error }) => {
            throw controller.signal.aborted ? stopped() : new Error(`No answer from ${url.host}${error.cause?.message ? ` (${error.cause.message})` : ''}.`);
          });
        const location = response.headers.get('location');
        if (location && [301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const next = siteOf(new URL(location, url).href);
          if (left === 0 || !mayFollow(url, next, method)) throw new Error(`${url.host} sends to ${next.host}, and the plugin has no permission for that.`);
          // A key is only for the site that it was given to.
          if (next.origin !== url.origin) for (const name of ['authorization', 'cookie', 'proxy-authorization', 'x-api-key']) sent.delete(name);
          url = next;
          continue;
        }
        const got = new Headers(response.headers);
        // It is already unpacked.
        if (got.has('content-encoding')) for (const name of ['content-encoding', 'content-length']) got.delete(name);
        this.all.set(id, { controller, read: response.body ? inPieces(response.body.getReader()) : async () => undefined });
        return { status: response.status, statusText: response.statusText, headers: [...got] };
      }
    } catch (error) {
      this.all.delete(id);
      throw error;
    }
  }

  /** What has arrived since the last time, once there is something. Nothing: it is the end. */
  async read(id: number): Promise<Uint8Array | undefined> {
    const open = this.all.get(id);
    if (!open) throw stopped();
    try {
      const piece = await open.read();
      if (!piece) this.all.delete(id);
      return piece;
    } catch (error) {
      this.all.delete(id);
      throw open.controller.signal.aborted ? stopped() : new Error(`The connection was cut: ${(error as Error).message}`);
    }
  }

  close(id: number): void {
    this.all.get(id)?.controller.abort();
    this.all.delete(id);
  }

  closeAll(): void {
    for (const id of [...this.all.keys()]) this.close(id);
  }
}

const stopped = () => Object.assign(new Error('The connection was closed.'), { name: 'AbortError' });

/** Goes on reading while the last piece travels, but not without limit. */
function inPieces(reader: ReadableStreamDefaultReader<Uint8Array>): () => Promise<Uint8Array | undefined> {
  let pieces: Uint8Array[] = [];
  let size = 0;
  let end: { error?: unknown } | undefined;
  let wake = () => {};
  let goOn = () => {};
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        pieces.push(value);
        size += value.length;
        wake();
        if (size >= MOST) await new Promise<void>((resolve) => { goOn = resolve; });
      }
      end = {};
    } catch (error) {
      end = { error };
    }
    wake();
  })();
  return async () => {
    if (size === 0 && !end) await new Promise<void>((resolve) => { wake = resolve; });
    if (size === 0) {
      if (end!.error) throw end!.error;
      return undefined;
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const piece of pieces) {
      all.set(piece, at);
      at += piece.length;
    }
    pieces = [];
    size = 0;
    goOn();
    return all;
  };
}
