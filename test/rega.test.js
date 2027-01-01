'use strict';

// Tests the transport to the CCU (build/lib/rega.js) with a local HTTP server instead of a CCU.
// Requires `npm run build`.

const assert = require('node:assert');
const http = require('node:http');
const { Rega, encodeScript } = require('../build/lib/rega');

const ANSWER = '<xml><exec>/rega.exe</exec></xml>';

describe('Rega', () => {
    let server;
    let rega;
    let bodies;
    let states;
    /** Answers the liveness probe, can be replaced by a test */
    let onCheck;
    /** Answers a script, can be replaced by a test */
    let onScript;

    beforeEach(async () => {
        bodies = [];
        states = [];
        onCheck = res => res.end('OK');
        onScript = (body, res) => res.end(`result of ${body}${ANSWER}`);

        server = http.createServer((req, res) => {
            if (req.url.startsWith('/ise/checkrega.cgi')) {
                onCheck(res);
                return;
            }
            const chunks = [];
            req.on('data', chunk => chunks.push(chunk));
            req.on('end', () => {
                const body = Buffer.concat(chunks).toString('latin1');
                bodies.push(body);
                onScript(body, res);
            });
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    });

    afterEach(async () => {
        rega?.destroy();
        rega = undefined;
        server.closeAllConnections();
        await new Promise(resolve => server.close(resolve));
    });

    /**
     * Creates the instance and resolves as soon as the CCU was `count` times ready
     *
     * @param count number of successful connections to wait for
     */
    function connect(count = 1) {
        const port = server.address().port;
        const log = () => {};
        return new Promise(resolve => {
            rega = new Rega({
                ccuIp: '127.0.0.1',
                port,
                webinterfacePort: port,
                reconnectionInterval: 0.05,
                requestTimeout: 300,
                logger: { silly: log, debug: log, info: log, warn: log, error: log },
                secure: false,
                username: '',
                password: '',
                readFile: () => Promise.resolve({ file: 'FILE' }),
                ready: err => {
                    states.push(err || 'ready');
                    if (states.filter(state => state === 'ready').length === count) {
                        resolve();
                    }
                },
            });
        });
    }

    const run = script => new Promise(resolve => rega.script(script, resolve));

    /** Waits until the condition is fulfilled, the timeout of mocha ends the waiting */
    async function waitFor(condition) {
        while (!condition()) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }
    }

    it('encodes scripts in ISO-8859-1 and replaces unknown characters', () => {
        assert.deepStrictEqual([...encodeScript('aü°€')], [0x61, 0xfc, 0xb0, 0x3f]);
    });

    it('executes the scripts one after the other', async () => {
        await connect();
        assert.deepStrictEqual(await Promise.all([run('A'), run('B')]), ['result of A', 'result of B']);
        assert.deepStrictEqual(bodies, ['A', 'B']);
    });

    it('answers all callers of a script that is still pending, but executes it only once', async () => {
        await connect();
        const results = await Promise.all([run('A'), rega.runScriptFile('x'), rega.runScriptFile('x')]);
        assert.deepStrictEqual(results, ['result of A', 'result of FILE', 'result of FILE']);
        assert.deepStrictEqual(bodies, ['A', 'FILE']);
    });

    it('reconnects if the CCU closes the connection in the middle of the answer', async () => {
        onScript = (_body, res) => {
            res.write('{"1": ');
            setTimeout(() => res.destroy(), 20);
        };
        const reconnected = connect(2);
        await waitFor(() => states.length);
        rega.script('A');
        await reconnected;
        assert.deepStrictEqual(states, ['ready', 'CCU unreachable', 'ready']);

        onScript = (body, res) => res.end(`result of ${body}${ANSWER}`);
        assert.strictEqual(await run('B'), 'result of B');
    });

    it('reconnects only once if the CCU stops in the middle of the answer', async () => {
        onScript = (_body, res) => res.write('{"1": ');
        const reconnected = connect(2);
        await waitFor(() => states.length);
        rega.script('A');
        await reconnected;
        assert.deepStrictEqual(states, ['ready', 'CCU unreachable', 'ready']);
    });

    it('tries again if the CCU accepts the connection, but does not answer', async () => {
        let calls = 0;
        onCheck = res => {
            if (++calls > 1) {
                res.end('OK');
            }
        };
        await connect();
        assert.deepStrictEqual(states, ['CCU unreachable', 'ready']);
    });
});
