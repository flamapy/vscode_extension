import { serviceId } from '@flamapy/ide-plugin-api';

/** Only in VS Code: the web IDE has no limit but the ones of the browser, so there `fetch` is enough. */
export interface NetworkService {
  /**
   * A `fetch` for the plugin of that address (its `import.meta.url`). Its own site needs no permission. For the
   * others the extension makes the request, after asking the user the first time.
   */
  fetchFor(plugin: string): typeof fetch;
}
export const Network = serviceId<NetworkService>('flamapy.network');

export interface NetworkRequest { plugin: string; url: string; method: string; headers: Array<[string, string]>; body?: Uint8Array }
export interface NetworkResponse { status: number; statusText: string; headers: Array<[string, string]> }
