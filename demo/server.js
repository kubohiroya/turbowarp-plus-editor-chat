// SPDX-License-Identifier: MPL-2.0
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {FakeGitHub} from '../test/github.js';
import {Miniflare, convertV4MiniflareOptions} from 'miniflare';

const own = new URL('../', import.meta.url);
const model = new URL('../node_modules/@kubohiroya/turbowarp-plus-editor-project-model/', import.meta.url);

/** The real relay on a local workerd. */
export async function startRelay(origin, port = 0, encryption = undefined, connections = undefined, issueLog = undefined) {
    const relay = new Miniflare(convertV4MiniflareOptions({host: '127.0.0.1', port, modulesRoot: fileURLToPath(new URL('dist/', own)),
        // Named one by one, the entry first.
        modules: ['relay/worker.js', 'relay/place.js', 'relay/room.js', 'protocol.js'].map(path => ({type: 'ESModule', path: fileURLToPath(new URL(`dist/${path}`, own))})),
        compatibilityDate: '2026-12-01', bindings: {ALLOWED_ORIGINS: origin, ...encryption && {ENCRYPTION: encryption}, ...issueLog && {ISSUE_LOG: issueLog}},
        ...connections && {ratelimits: {CONNECTIONS: {namespace_id: '1', simple: {limit: connections, period: 60}}}},
        durableObjects: {CHAT_ROOMS: {className: 'ChatRoomObject', useSQLite: true}}}));
    return {relay, port: Number((await relay.ready).port)};
}

/** The demonstration page with its relay. */
export async function start(port = 0, encryption = undefined, issueLog = undefined) {
    let relayPort;
    // One GitHub for everyone who has the page open. `?github=<login>` signs in.
    const github = new FakeGitHub({now: Date.now()});
    const server = createServer(async (request, response) => {
        const path = request.url.split('?')[0];
        try {
            if (path === '/github') {
                let text = '';
                for await (const part of request) text += part;
                const {login, name, method, args} = JSON.parse(text), repository = name ? await github.host(login).open(name) : await github.host(login).current();
                return response.end(JSON.stringify((method ? await repository[method](...args) : repository) ?? null));
            }
            if (path === '/') {
                response.setHeader('content-type', 'text/html');
                return response.end((await readFile(new URL('demo/index.html', own), 'utf8')).replace('__RELAY_PORT__', relayPort));
            }
            const match = /^\/(model\/)?(dist\/[a-z-]+\.js|src\/styles\.css)$/u.exec(path);
            if (!match) throw Error('path');
            response.setHeader('content-type', path.endsWith('.css') ? 'text/css' : 'text/javascript');
            response.end(await readFile(new URL(match[2], match[1] ? model : own)));
        } catch {response.statusCode = 404; response.end();}
    });
    await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const {relay, port: started} = await startRelay(origin, 0, encryption, undefined, issueLog);
    relayPort = started;
    return {origin, relay, github, async stop() {await relay.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));}};
}
