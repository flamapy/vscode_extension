import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { Connections, mayFollow, siteOf } from './network';

const servers: Server[] = [];
afterEach(() => { for (const server of servers.splice(0)) { server.closeAllConnections(); server.close(); } });
async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const request = (url: string, more = {}) => ({ plugin: 'https://a.b/p.js', url, method: 'GET', headers: [] as Array<[string, string]>, ...more });
async function whole(connections: Connections, id: number): Promise<string> {
  let text = '';
  for (let piece = await connections.read(id); piece; piece = await connections.read(id)) text += Buffer.from(piece).toString();
  return text;
}

it('asks before it connects, and sends nothing without permission', async () => {
  const seen = vi.fn();
  const site = await serve((_, response) => { seen(); response.end(); });
  const allow = vi.fn(async () => false);
  await expect(new Connections(allow).open(request(`${site}/x`), 1)).rejects.toThrow(/was not allowed to connect to 127\.0\.0\.1:\d+\./);
  expect(allow).toHaveBeenCalledWith('https://a.b/p.js', expect.objectContaining({ origin: site }));
  expect(seen).not.toHaveBeenCalled();
});

it('sends the request and gives the answer as it arrives', async () => {
  const site = await serve(async (incoming, response) => {
    let body = '';
    for await (const piece of incoming) body += piece;
    response.writeHead(201, { 'x-got': `${incoming.method} ${incoming.headers.authorization} ${body}` });
    response.write('one');
    setTimeout(() => response.end('two'), 80);
  });
  const connections = new Connections(async () => true);
  const { status, headers } = await connections.open(request(site, { method: 'POST', headers: [['authorization', 'Bearer k']], body: Buffer.from('hi') }), 1);
  expect([status, Object.fromEntries(headers)['x-got']]).toEqual([201, 'POST Bearer k hi']);
  expect(Buffer.from((await connections.read(1))!).toString()).toBe('one');
  expect(await whole(connections, 1)).toBe('two');
});

it('gives all of something large, and does not read it all at once', async () => {
  let sent = 0;
  const site = await serve(async (_, response) => {
    for (let i = 0; i < 64; i++) {
      if (!response.write(Buffer.alloc(1024 * 1024, i))) await new Promise<void>((resolve) => { response.once('drain', resolve); });
      sent++;
    }
    response.end();
  });
  const connections = new Connections(async () => true);
  await connections.open(request(site), 1);
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  expect(sent).toBeLessThan(40);
  let size = 0;
  for (let piece = await connections.read(1); piece; piece = await connections.read(1)) size += piece.length;
  expect(size).toBe(64 * 1024 * 1024);
});

it('stops', async () => {
  const closed = vi.fn();
  const site = await serve((_, response) => { response.on('close', closed); response.write('a'); });
  const connections = new Connections(async () => true);
  await connections.open(request(site), 1);
  await connections.read(1);
  const next = connections.read(1);
  connections.closeAll();
  await expect(next).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  let decide = (_: boolean) => {};
  const slow = new Connections(() => new Promise<boolean>((resolve) => { decide = resolve; }));
  const opening = slow.open(request(site), 2);
  slow.close(2);
  decide(true);
  await expect(opening).rejects.toMatchObject({ name: 'AbortError' });
});

it('says when nobody answers', async () => {
  await expect(new Connections(async () => true).open(request('http://127.0.0.1:1/'), 1)).rejects.toThrow('No answer from 127.0.0.1:1');
});

it('does not let a site send a plugin to another one in the network', async () => {
  const seen = vi.fn();
  const other = await serve((_, response) => { seen(); response.end('secret'); });
  const site = await serve(({ url }, response) => (url === '/ok' ? response.end('fine') : response.writeHead(302, { location: url === '/here' ? '/ok' : other }).end()));
  const connections = new Connections(async () => true);
  await connections.open(request(`${site}/here`), 1);
  expect(await whole(connections, 1)).toBe('fine');
  await expect(connections.open(request(`${site}/away`), 2)).rejects.toThrow('has no permission for that');
  expect(seen).not.toHaveBeenCalled();
  const from = new URL('https://huggingface.co/a');
  expect(['https://cdn.hf.co/b', 'http://cdn.hf.co/b', 'https://192.168.1.4/', 'https://router/', 'https://localhost:3/', 'https://[::1]/', 'https://nas.local/'].map((to) => mayFollow(from, new URL(to), 'GET')))
    .toEqual([true, false, false, false, false, false, false]);
  expect(mayFollow(from, new URL('https://cdn.hf.co/b'), 'POST')).toBe(false);
});

it('only takes web addresses', () => {
  for (const address of ['file:///etc/passwd', 'x', 'ftp://a.b/', 'http://me:pass@a.b/']) expect(() => siteOf(address)).toThrow('A plugin can');
});
