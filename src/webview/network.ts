import type { NetworkRequest, NetworkResponse, NetworkService } from '../shared/network';

/** The requests of the plugins, that the extension makes. `ask` sends it a call. */
export function createNetwork(ask: (name: 'open' | 'read' | 'close', ...args: unknown[]) => Promise<unknown>): NetworkService {
  let lastId = 0;
  return {
    fetchFor: (plugin) => async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).origin === new URL(plugin).origin) return fetch(request);
      const { signal } = request;
      signal.throwIfAborted();
      const id = ++lastId;
      const close = () => void ask('close', id);
      signal.addEventListener('abort', close, { once: true });
      const isDone = () => signal.removeEventListener('abort', close);
      try {
        const body = request.body || init?.body ? new Uint8Array(await request.arrayBuffer()) : undefined;
        const sent: NetworkRequest = { plugin, url: request.url, method: request.method, headers: [...request.headers], body };
        const { status, statusText, headers } = (await ask('open', sent, id)) as NetworkResponse;
        const stream = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const piece = (await ask('read', id)) as Uint8Array | undefined;
              if (piece) return controller.enqueue(piece);
              isDone();
              controller.close();
            } catch (error) {
              isDone();
              controller.error(signal.aborted ? signal.reason : error);
            }
          },
          cancel() {
            isDone();
            close();
          },
        }, { highWaterMark: 0 });
        const hasBody = ![101, 204, 205, 304].includes(status);
        if (!hasBody) await stream.cancel();
        return new Response(hasBody ? stream : null, { status, statusText, headers });
      } catch (error) {
        isDone();
        throw signal.aborted ? signal.reason : error;
      }
    },
  };
}
