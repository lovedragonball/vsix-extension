import * as vscode from 'vscode';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import * as net from 'net';
import * as crypto from 'crypto';
import * as os from 'os';
import { URL } from 'url';

// ================================
// Types
// ================================
interface CDPTarget {
    id: string;
    title: string;
    type: string;
    url: string;
    webSocketDebuggerUrl: string;
}

interface CDPMessage {
    id?: number;
    method?: string;
    params?: Record<string, unknown>;
    result?: unknown;
    error?: { code: number; message: string };
}

// ================================
// Simple WebSocket Implementation
// ================================
class SimpleWebSocket {
    private socket: net.Socket | null = null;
    private connected = false;
    private messageHandlers: ((data: string) => void)[] = [];
    private closeHandlers: (() => void)[] = [];
    private buffer = '';

    constructor(private wsUrl: string) { }

    async connect(): Promise<void> {
        return new Promise((resolve, reject) => {
            let settled = false;
            let connectTimeout: NodeJS.Timeout | null = null;

            const safeResolve = () => {
                if (settled) return;
                settled = true;
                if (connectTimeout) clearTimeout(connectTimeout);
                resolve();
            };

            const safeReject = (err: Error) => {
                if (settled) return;
                settled = true;
                if (connectTimeout) clearTimeout(connectTimeout);
                reject(err);
            };

            try {
                const url = new URL(this.wsUrl);
                const port = parseInt(url.port) || 80;
                const host = url.hostname;
                const wsPath = url.pathname + url.search;

                log(`🔌 WebSocket connecting to ${host}:${port}${wsPath}`);

                // Force IPv4 to avoid ::1 issues
                this.socket = net.createConnection({
                    host: host === 'localhost' ? '127.0.0.1' : host,
                    port,
                    family: 4 // Force IPv4
                }, () => {
                    log(`🔌 TCP connected, sending WebSocket handshake...`);
                    const key = crypto.randomBytes(16).toString('base64');
                    const request = [
                        `GET ${wsPath} HTTP/1.1`,
                        `Host: ${host}:${port}`,
                        'Upgrade: websocket',
                        'Connection: Upgrade',
                        `Sec-WebSocket-Key: ${key}`,
                        'Sec-WebSocket-Version: 13',
                        '', ''
                    ].join('\r\n');
                    this.socket!.write(request);
                });

                this.socket.on('data', (data) => {
                    const str = data.toString();
                    if (!this.connected && !settled) {
                        log(`🔌 Received response: ${str.substring(0, 50)}...`);
                        // Check for 101 status code (success) - various formats:
                        // "HTTP/1.1 101 Switching Protocols" or "HTTP/1.1 101 WebSocket Protocol Handshake"
                        if (str.includes('HTTP/1.1 101')) {
                            this.connected = true;
                            log(`✅ WebSocket handshake complete!`);
                            safeResolve();
                            const headerEnd = str.indexOf('\r\n\r\n');
                            if (headerEnd !== -1 && headerEnd + 4 < str.length) {
                                this.processData(data.slice(headerEnd + 4));
                            }
                        } else if (str.includes('HTTP/1.1 4') || str.includes('HTTP/1.1 5')) {
                            // Only fail on 4xx or 5xx errors
                            log(`❌ WebSocket handshake failed: ${str.substring(0, 100)}`);
                            safeReject(new Error(`WebSocket handshake failed: ${str.substring(0, 50)}`));
                        }
                    } else {
                        this.processData(data);
                    }
                });

                this.socket.on('error', (err) => {
                    log(`❌ Socket error: ${err.message}`);
                    safeReject(err);
                });
                this.socket.on('close', () => {
                    this.connected = false;
                    this.closeHandlers.forEach(h => h());
                });

                connectTimeout = setTimeout(() => {
                    if (!this.connected && !settled) {
                        log(`❌ WebSocket connection timeout after 10s`);
                        this.socket?.destroy();
                        safeReject(new Error('Connection timeout'));
                    }
                }, 10000);
            } catch (err) {
                log(`❌ WebSocket connect error: ${err}`);
                safeReject(err);
            }
        });
    }

    private processData(data: Buffer): void {
        let offset = 0;
        while (offset < data.length) {
            if (offset + 2 > data.length) break;
            const byte1 = data[offset];
            const byte2 = data[offset + 1];
            const opcode = byte1 & 0x0f;
            const masked = (byte2 & 0x80) !== 0;
            let payloadLen = byte2 & 0x7f;
            offset += 2;

            if (payloadLen === 126) {
                if (offset + 2 > data.length) break;
                payloadLen = data.readUInt16BE(offset);
                offset += 2;
            } else if (payloadLen === 127) {
                if (offset + 8 > data.length) break;
                payloadLen = Number(data.readBigUInt64BE(offset));
                offset += 8;
            }

            if (masked) offset += 4;
            if (offset + payloadLen > data.length) break;

            const payload = data.slice(offset, offset + payloadLen).toString('utf8');
            offset += payloadLen;

            if (opcode === 1) {
                this.buffer += payload;
                try {
                    JSON.parse(this.buffer);
                    this.messageHandlers.forEach(h => h(this.buffer));
                    this.buffer = '';
                } catch { }
            } else if (opcode === 8) {
                this.close();
            }
        }
    }

    send(data: string): void {
        if (!this.socket || !this.connected) return;
        const payload = Buffer.from(data, 'utf8');
        const len = payload.length;

        let header: Buffer;
        if (len < 126) {
            header = Buffer.alloc(6);
            header[0] = 0x81;
            header[1] = 0x80 | len;
        } else if (len < 65536) {
            header = Buffer.alloc(8);
            header[0] = 0x81;
            header[1] = 0x80 | 126;
            header.writeUInt16BE(len, 2);
        } else {
            header = Buffer.alloc(14);
            header[0] = 0x81;
            header[1] = 0x80 | 127;
            header.writeBigUInt64BE(BigInt(len), 2);
        }

        const mask = crypto.randomBytes(4);
        header.set(mask, header.length - 4);
        const maskedPayload = Buffer.alloc(len);
        for (let i = 0; i < len; i++) {
            maskedPayload[i] = payload[i] ^ mask[i % 4];
        }
        this.socket.write(Buffer.concat([header, maskedPayload]));
    }

    on(event: 'message' | 'close', handler: (data?: unknown) => void): void {
        if (event === 'message') this.messageHandlers.push(handler as (data: string) => void);
        if (event === 'close') this.closeHandlers.push(handler as () => void);
    }

    off(event: 'message', handler: (data: string) => void): void {
        this.messageHandlers = this.messageHandlers.filter(h => h !== handler);
    }

    close(): void {
        if (this.socket) {
            try { this.socket.write(Buffer.from([0x88, 0x80, 0, 0, 0, 0])); } catch { }
            this.socket.destroy();
            this.socket = null;
        }
        this.connected = false;
    }

    get readyState(): number {
        return this.connected ? 1 : 0;
    }
}


// ================================
// State
// ================================
let statusBarItem: vscode.StatusBarItem;
let cdpConnection: SimpleWebSocket | null = null;
let messageId = 1;
let isActive = false;
let cdpClickInterval: NodeJS.Timeout | null = null;
let lastCdpClickAt = 0;
let lastCdpProbeAt = 0;
let lastCrossTargetAt = 0;
let crossTargetInFlight = false;
let scriptContent = '';
let userEmail: string | undefined;
let isLicenseValid = false;

const CDP_PORT = 9222;
const API_BASE_URL = 'https://auto-accept-api.vercel.app/api';
const outputChannel = vscode.window.createOutputChannel('Auto Accept CDP');

function log(message: string): void {
    outputChannel.appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
}

// ================================
// Device Fingerprinting & Security
// ================================
function getDeviceFingerprint(): string {
    const data = [
        os.hostname(),
        os.userInfo().username,
        os.platform(),
        os.arch(),
        os.cpus()[0]?.model || 'unknown'
    ].join('|');
    return crypto.createHash('sha256').update(data).digest('hex').substring(0, 32);
}

function getMachineId(): string {
    // Create unique machine identifier
    const networkInterfaces = os.networkInterfaces();
    let macAddress = '';
    for (const [, iface] of Object.entries(networkInterfaces)) {
        if (iface) {
            for (const info of iface) {
                if (!info.internal && info.mac && info.mac !== '00:00:00:00:00:00') {
                    macAddress = info.mac;
                    break;
                }
            }
        }
        if (macAddress) break;
    }
    const data = os.hostname() + os.userInfo().username + macAddress;
    return crypto.createHash('sha256').update(data).digest('hex');
}

// Owner machine hashes (encrypted) - ไม่เปิดเผย email ใน code
const OWNER_MACHINE_HASHES: string[] = [
    '44e7ceddc7f6a307598eb4ec06b7c8475ac55fa4312edf8c13ad79883f4ad64f', // Owner machine 1
];

function isOwnerMachine(): boolean {
    const machineId = getMachineId();
    const machineHash = crypto.createHash('sha256').update(machineId + 'auto-accept-salt-2026').digest('hex');
    return OWNER_MACHINE_HASHES.includes(machineHash);
}

// ================================
// License Verification
// ================================
async function verifyLicense(context: vscode.ExtensionContext): Promise<{ valid: boolean; message: string; daysRemaining?: number }> {
    const savedEmail = context.globalState.get<string>('autoAccept.email');
    const savedLicenseKey = context.globalState.get<string>('autoAccept.licenseKey');
    const deviceFingerprint = getDeviceFingerprint();

    // Owner machine check (no email needed, just machine verification)
    if (isOwnerMachine()) {
        userEmail = 'owner';
        isLicenseValid = true;
        log(`🔑 Owner machine verified: ${deviceFingerprint.substring(0, 8)}...`);
        return { valid: true, message: 'Owner machine - unlimited access' };
    }

    if (!savedEmail || !savedLicenseKey) {
        return { valid: false, message: 'No license found. Please subscribe first.' };
    }

    try {
        const response = await fetch(`${API_BASE_URL}/verify-license`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ licenseKey: savedLicenseKey })
        });

        const data = await response.json() as {
            valid?: boolean;
            subscription?: { status: string; trial_end?: string; current_period_end?: string };
            error?: string
        };

        if (data.valid && data.subscription) {
            const status = data.subscription.status;

            // Check subscription status
            if (status === 'active' || status === 'trialing') {
                userEmail = savedEmail;
                isLicenseValid = true;

                // Calculate days remaining
                let daysRemaining = 0;
                const endDate = data.subscription.trial_end || data.subscription.current_period_end;
                if (endDate) {
                    daysRemaining = Math.ceil((new Date(endDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                }

                return {
                    valid: true,
                    message: status === 'trialing' ? `Trial active - ${daysRemaining} days remaining` : 'Subscription active',
                    daysRemaining
                };
            } else if (status === 'canceled' || status === 'past_due' || status === 'unpaid') {
                isLicenseValid = false;
                return { valid: false, message: 'Subscription expired or canceled. Please renew.' };
            }
        }

        isLicenseValid = false;
        return { valid: false, message: data.error || 'License verification failed' };
    } catch (error) {
        log(`License check error: ${error}`);
        // Allow offline usage if previously verified
        if (savedEmail && savedLicenseKey) {
            isLicenseValid = true;
            return { valid: true, message: 'Offline mode - using cached license' };
        }
        return { valid: false, message: 'Network error. Please check your connection.' };
    }
}

async function promptForSubscription(): Promise<void> {
    const result = await vscode.window.showInformationMessage(
        '🚀 Auto Accept Pro - Subscribe to use this extension',
        'Start Free Trial',
        'Enter License Key'
    );

    if (result === 'Start Free Trial') {
        vscode.commands.executeCommand('autoAccept.openSettings');
    } else if (result === 'Enter License Key') {
        const email = await vscode.window.showInputBox({
            prompt: 'Enter your registered email',
            placeHolder: 'your@email.com'
        });

        if (email) {
            const licenseKey = await vscode.window.showInputBox({
                prompt: 'Enter your license key',
                placeHolder: 'XXXX-XXXX-XXXX-XXXX'
            });

            if (licenseKey) {
                const context = (global as Record<string, unknown>).extensionContext as vscode.ExtensionContext;
                await context.globalState.update('autoAccept.email', email);
                await context.globalState.update('autoAccept.licenseKey', licenseKey);
                vscode.window.showInformationMessage('License saved! Try turning ON again.');
            }
        }
    }
}

// ================================
// Dynamic Paths
// ================================
function getScriptPath(context: vscode.ExtensionContext): string {
    // Script อยู่ใน extension folder
    return path.join(context.extensionPath, 'console-script.js');
}

// ================================
// CDP Functions
// ================================
async function listCDPTargets(): Promise<CDPTarget[]> {
    const tryConnect = async (host: string): Promise<CDPTarget[]> => {
        return new Promise((resolve, reject) => {
            log(`📡 Connecting to http://${host}:${CDP_PORT}/json ...`);
            const options = {
                hostname: host,
                port: CDP_PORT,
                path: '/json',
                method: 'GET',
                family: 4 // Force IPv4 to avoid ::1 issues
            };

            const req = http.request(options, (res) => {
                let data = '';
                res.on('data', (chunk) => (data += chunk));
                res.on('end', () => {
                    if (res.statusCode !== 200) {
                        reject(new Error(`HTTP ${res.statusCode}`));
                        return;
                    }
                    try {
                        const targets = JSON.parse(data) as CDPTarget[];
                        log(`📋 HTTP response from ${host}: ${targets.length} targets`);
                        resolve(targets);
                    } catch (e) {
                        reject(new Error(`Parse error: ${e}`));
                    }
                });
            });

            req.on('error', (err) => {
                log(`❌ Error connecting to ${host}: ${err.message}`);
                safeReject(err);
            });

            req.setTimeout(5000, () => {
                req.destroy();
                reject(new Error('Timeout'));
            });

            req.end();
        });
    };

    // Try 127.0.0.1 first (most likely), then localhost
    try {
        return await tryConnect('127.0.0.1');
    } catch (e1) {
        log(`⚠️ 127.0.0.1 failed, trying localhost...`);
        try {
            return await tryConnect('localhost');
        } catch (e2) {
            throw new Error(`Connection failed: ${e1} / ${e2}`);
        }
    }
}

async function connectToCDP(wsUrl: string): Promise<SimpleWebSocket> {
    const ws = new SimpleWebSocket(wsUrl);
    ws.on('close', () => {
        log('🔌 CDP disconnected');
        cdpConnection = null;
        isActive = false;
        stopCdpClickLoop();
        updateStatusBar();
    });
    await ws.connect();
    log('✅ Connected to CDP');
    return ws;
}

async function sendCDPCommand(ws: SimpleWebSocket, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    return new Promise((resolve, reject) => {
        const id = messageId++;
        const timeout = setTimeout(() => reject(new Error('CDP command timeout')), 10000);

        const handler = (data: unknown) => {
            try {
                const response = JSON.parse(data as string) as CDPMessage;
                if (response.id === id) {
                    clearTimeout(timeout);
                    ws.off('message', handler as (data: string) => void);
                    if (response.error) reject(new Error(response.error.message));
                    else resolve(response.result);
                }
            } catch { }
        };

        ws.on('message', handler);
        ws.send(JSON.stringify({ id, method, params }));
    });
}

async function enableCdpClickMode(): Promise<void> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return;
    try {
        await sendCDPCommand(cdpConnection, 'Runtime.evaluate', {
            expression: 'window.__AUTO_ACCEPT_V40__ && window.__AUTO_ACCEPT_V40__.setUseCdpClick && window.__AUTO_ACCEPT_V40__.setUseCdpClick(true);',
            returnByValue: true
        });
    } catch { }
}

async function disableCdpClickMode(): Promise<void> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return;
    try {
        await sendCDPCommand(cdpConnection, 'Runtime.evaluate', {
            expression: 'window.__AUTO_ACCEPT_V40__ && window.__AUTO_ACCEPT_V40__.setUseCdpClick && window.__AUTO_ACCEPT_V40__.setUseCdpClick(false);',
            returnByValue: true
        });
    } catch { }
}

async function getPendingClick(): Promise<{ x: number; y: number; ts?: number } | null> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return null;
    try {
        const result = await sendCDPCommand(cdpConnection, 'Runtime.evaluate', {
            expression: 'window.__AUTO_ACCEPT_V40__ && window.__AUTO_ACCEPT_V40__.getPendingClick ? window.__AUTO_ACCEPT_V40__.getPendingClick() : null;',
            returnByValue: true
        }) as { result?: { value?: { x?: number; y?: number; ts?: number } } };
        const value = result?.result?.value as { x?: number; y?: number; ts?: number } | null | undefined;
        if (!value || typeof value.x !== 'number' || typeof value.y !== 'number') return null;
        return { x: value.x, y: value.y, ts: typeof value.ts === 'number' ? value.ts : undefined };
    } catch {
        return null;
    }
}

async function clearPendingClick(): Promise<void> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return;
    try {
        await sendCDPCommand(cdpConnection, 'Runtime.evaluate', {
            expression: 'window.__AUTO_ACCEPT_V40__ && window.__AUTO_ACCEPT_V40__.clearPendingClick && window.__AUTO_ACCEPT_V40__.clearPendingClick();',
            returnByValue: true
        });
    } catch { }
}

async function dispatchNativeClick(x: number, y: number): Promise<void> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return;
    await sendCDPCommand(cdpConnection, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x,
        y,
        button: 'left',
        clickCount: 1
    });
    await sendCDPCommand(cdpConnection, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
        buttons: 1
    });
    await sendCDPCommand(cdpConnection, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
        buttons: 0
    });
}

async function dispatchNativeClickOn(ws: SimpleWebSocket, x: number, y: number): Promise<void> {
    if (!ws || ws.readyState !== 1) return;
    await sendCDPCommand(ws, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x,
        y,
        button: 'left',
        clickCount: 1
    });
    await sendCDPCommand(ws, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x,
        y,
        button: 'left',
        clickCount: 1,
        buttons: 1
    });
    await sendCDPCommand(ws, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x,
        y,
        button: 'left',
        clickCount: 1,
        buttons: 0
    });
}

async function getAcceptPointViaCDP(socket?: SimpleWebSocket): Promise<{ x: number; y: number; label?: string } | null> {
    const ws = socket || cdpConnection;
    if (!ws || ws.readyState !== 1) return null;
    try {
        const expression = `(() => {
            try {
                function normalize(text) {
                    return (text || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                }
                function getDirectText(el) {
                    var text = '';
                    if (!el || !el.childNodes) return text;
                    for (var i = 0; i < el.childNodes.length; i++) {
                        var node = el.childNodes[i];
                        if (node.nodeType === 3) text += node.textContent || '';
                    }
                    return text.trim();
                }
                function getLabel(text) {
                    var t = normalize(text);
                    if (!t) return null;
                    if (t.indexOf('accept all') === 0 || t.indexOf('acceptall') === 0) return 'Accept all';
                    if (t.indexOf('accept') === 0) return 'Accept';
                    if (t.indexOf('retry') === 0) return 'Retry';
                    if (t.indexOf('allow') === 0) return 'Allow';
                    return null;
                }
                function querySelectorAllDeep(root, selector) {
                    var results = [];
                    if (!root) return results;
                    try {
                        results = results.concat([].slice.call(root.querySelectorAll(selector)));
                    } catch (e) { }

                    var allNodes = [];
                    try {
                        allNodes = root.querySelectorAll ? root.querySelectorAll('*') : [];
                    } catch (e2) { }

                    for (var i = 0; i < allNodes.length; i++) {
                        var node = allNodes[i];
                        if (node && node.shadowRoot) {
                            results = results.concat(querySelectorAllDeep(node.shadowRoot, selector));
                        }
                    }

                    return results;
                }
                var selectors = [
                    'button.bg-ide-button-background',
                    'span.bg-ide-button-background',
                    '[data-action]',
                    '[data-testid]',
                    '[role=\"button\"]',
                    'button',
                    'span',
                    'div',
                    'a'
                ];
                var list = querySelectorAllDeep(document, selectors.join(','));
                for (var i = 0; i < list.length; i++) {
                    var el = list[i];
                    var label = getLabel(getDirectText(el) || el.textContent || '');
                    if (!label) continue;
                    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                    if (!rect || rect.width <= 0 || rect.height <= 0) continue;
                    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, label: label };
                }
                var frames = document.querySelectorAll('iframe, webview');
                for (var f = 0; f < frames.length; f++) {
                    try {
                        var doc = frames[f].contentDocument;
                        if (!doc) continue;
                        var innerList = querySelectorAllDeep(doc, selectors.join(','));
                        for (var k = 0; k < innerList.length; k++) {
                            var innerEl = innerList[k];
                            var innerLabel = getLabel(getDirectText(innerEl) || innerEl.textContent || '');
                            if (!innerLabel) continue;
                            var innerRect = innerEl.getBoundingClientRect ? innerEl.getBoundingClientRect() : null;
                            if (!innerRect || innerRect.width <= 0 || innerRect.height <= 0) continue;
                            return { x: innerRect.left + innerRect.width / 2, y: innerRect.top + innerRect.height / 2, label: innerLabel };
                        }
                    } catch (e) { }
                }

                return null;
            } catch (e) {
                return null;
            }
        })()`;

        const result = await sendCDPCommand(ws, 'Runtime.evaluate', {
            expression,
            returnByValue: true
        }) as { result?: { value?: { x?: number; y?: number; label?: string } | null } };

        const value = result?.result?.value;
        if (!value || typeof value.x !== 'number' || typeof value.y !== 'number') return null;
        return { x: value.x, y: value.y, label: value.label };
    } catch {
        return null;
    }
}

function baseTargetScore(target: CDPTarget): number {
    const url = (target.url || '').toLowerCase();
    const title = (target.title || '').toLowerCase();
    let score = 0;
    if (target.type === 'iframe') score += 2;
    if (url.startsWith('vscode-webview://')) score += 4;
    if (url.startsWith('vscode-file://')) score += 2;
    if (title.includes('vscode')) score += 1;
    if (url.includes('antigravity') || url.includes('cascade')) score += 2;
    if (title.includes('devtools') || url.startsWith('devtools://')) score -= 6;
    if (title === 'launchpad') score -= 2;
    return score;
}

async function probeTargetScore(wsUrl: string): Promise<number> {
    const ws = new SimpleWebSocket(wsUrl);
    try {
        await ws.connect();
        await sendCDPCommand(ws, 'Runtime.enable');
        const expression = `(() => {
            try {
                function normalize(text) {
                    return (text || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                }
                function getDirectText(el) {
                    var text = '';
                    if (!el || !el.childNodes) return text;
                    for (var i = 0; i < el.childNodes.length; i++) {
                        var node = el.childNodes[i];
                        if (node.nodeType === 3) text += node.textContent || '';
                    }
                    return text.trim();
                }
                function isAction(text) {
                    var t = normalize(text);
                    if (!t) return false;
                    return t.indexOf('accept all') === 0 ||
                        t.indexOf('acceptall') === 0 ||
                        t.indexOf('accept') === 0 ||
                        t.indexOf('retry') === 0 ||
                        t.indexOf('allow') === 0;
                }
                var hasCascade = !!document.querySelector('#cascade');
                var hasCancel = !!document.querySelector('[data-tooltip-id=\"input-send-button-cancel-tooltip\"]');
                var hasIdeClass = !!document.querySelector('[class*=\"ide-\"]');
                var hasButtons = !!document.querySelector('.bg-ide-button-background');
                var hasAccept = false;
                var list = document.querySelectorAll('button, span, [role=\"button\"], [data-action], [data-testid], a, [tabindex]');
                for (var i = 0; i < list.length; i++) {
                    var el = list[i];
                    var text = getDirectText(el) || el.textContent || '';
                    if (!isAction(text)) continue;
                    var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
                    if (rect && rect.width > 0 && rect.height > 0) { hasAccept = true; break; }
                }
                return { hasCascade, hasCancel, hasIdeClass, hasButtons, hasAccept };
            } catch (e) {
                return { error: true };
            }
        })()`;

        const result = await sendCDPCommand(ws, 'Runtime.evaluate', {
            expression,
            returnByValue: true
        }) as { result?: { value?: { hasCascade?: boolean; hasCancel?: boolean; hasIdeClass?: boolean; hasButtons?: boolean; hasAccept?: boolean; error?: boolean } } };

        const value = result?.result?.value;
        if (!value || value.error) return -1;

        let score = 0;
        if (value.hasAccept) score += 6;
        if (value.hasButtons) score += 3;
        if (value.hasCancel) score += 2;
        if (value.hasCascade) score += 2;
        if (value.hasIdeClass) score += 1;
        return score;
    } catch {
        return -1;
    } finally {
        try { ws.close(); } catch { }
    }
}

async function selectBestTarget(targets: CDPTarget[]): Promise<CDPTarget | null> {
    const candidates = targets.filter(t => t.webSocketDebuggerUrl && !t.url?.startsWith('devtools://'));
    if (!candidates.length) return null;

    const scored = candidates.map(t => ({ target: t, base: baseTargetScore(t) }))
        .sort((a, b) => b.base - a.base);

    const maxProbeTargets = Math.min(scored.length, 6);
    let best = { target: scored[0].target, score: scored[0].base, probe: 0 };

    for (let i = 0; i < maxProbeTargets; i++) {
        const entry = scored[i];
        const probe = await probeTargetScore(entry.target.webSocketDebuggerUrl);
        const total = entry.base + (probe > 0 ? probe : 0);
        log(`dY"n Probe target: ${entry.target.title || entry.target.url} | base=${entry.base} probe=${probe} total=${total}`);
        if (total > best.score) {
            best = { target: entry.target, score: total, probe };
        }
    }

    return best.target;
}

async function tryCrossTargetClick(): Promise<boolean> {
    if (crossTargetInFlight) return false;
    const now = Date.now();
    if (now - lastCrossTargetAt < 2000) return false;
    lastCrossTargetAt = now;
    crossTargetInFlight = true;
    try {
        const targets = await listCDPTargets();
        const candidates = targets
            .filter(t => t.webSocketDebuggerUrl && !t.url?.startsWith('devtools://'))
            .map(t => ({ target: t, base: baseTargetScore(t) }))
            .sort((a, b) => b.base - a.base)
            .slice(0, 4);

        for (const entry of candidates) {
            const ws = new SimpleWebSocket(entry.target.webSocketDebuggerUrl);
            try {
                await ws.connect();
                await sendCDPCommand(ws, 'Runtime.enable');
                const point = await getAcceptPointViaCDP(ws);
                if (!point) {
                    ws.close();
                    continue;
                }
                await dispatchNativeClickOn(ws, point.x, point.y);
                ws.close();
                log(`dY"% Cross-target click (${point.label || 'unknown'}) on ${entry.target.title || entry.target.url}`);
                lastCdpClickAt = Date.now();
                return true;
            } catch {
                try { ws.close(); } catch { }
            }
        }
    } catch { }
    finally {
        crossTargetInFlight = false;
    }
    return false;
}

function startCdpClickLoop(): void {
    if (cdpClickInterval) return;
    cdpClickInterval = setInterval(async () => {
        if (!isActive || !cdpConnection || cdpConnection.readyState !== 1) return;
        const now = Date.now();
        if (now - lastCdpClickAt < 500) return;
        const pending = await getPendingClick();
        if (pending) {
            if (pending.ts && pending.ts <= lastCdpClickAt) return;
            try {
                await dispatchNativeClick(pending.x, pending.y);
                lastCdpClickAt = Date.now();
                await clearPendingClick();
                log(`dY"% Native CDP click at (${Math.round(pending.x)}, ${Math.round(pending.y)})`);
            } catch { }
            return;
        }

        if (now - lastCdpProbeAt < 1000) return;
        lastCdpProbeAt = now;
        try {
            const direct = await getAcceptPointViaCDP();
            if (direct) {
                await dispatchNativeClick(direct.x, direct.y);
                lastCdpClickAt = Date.now();
                log(`dY"% CDP direct click (${direct.label || 'unknown'}) at (${Math.round(direct.x)}, ${Math.round(direct.y)})`);
                return;
            }
        } catch { }

        await tryCrossTargetClick();
    }, 500);
}

function stopCdpClickLoop(): void {
    if (cdpClickInterval) {
        clearInterval(cdpClickInterval);
        cdpClickInterval = null;
    }
}

// ================================
// Show Setup Instructions in Editor
// ================================
async function showSetupInstructions(errorMessage?: string): Promise<void> {
    const errorSection = errorMessage ? `
║                                                                              ║
║   🛑 ERROR DETAILS:                                                          ║
║   ${errorMessage.padEnd(74).substring(0, 74)} ║
║                                                                              ║` : '';

    const content = `
╔══════════════════════════════════════════════════════════════════════════════╗
║                                                                              ║
║   ⚠️  CDP NOT DETECTED - SETUP REQUIRED                                      ║
║                                                                              ║${errorSection}
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║   Antigravity ต้องเปิดด้วย CDP mode ก่อนถึงจะใช้ Auto Accept ได้               ║
║                                                                              ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║   📌 วิธีแก้ไข (ทำครั้งเดียว):                                                  ║
║                                                                              ║
║   1. คลิกขวาที่ Antigravity shortcut บน Desktop หรือ Start Menu              ║
║   2. เลือก Properties                                                        ║
║   3. ในช่อง Target ให้เพิ่มต่อท้าย:                                            ║
║                                                                              ║
║      --remote-debugging-port=9222                                            ║
║                                                                              ║
║   4. กด OK                                                                   ║
║   5. ปิด Antigravity แล้วเปิดใหม่                                              ║
║                                                                              ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║   🔧 หรือรัน PowerShell command นี้ (Auto-fix ทุก shortcuts):                  ║
║                                                                              ║
║   $WshShell = New-Object -ComObject WScript.Shell                            ║
║   @(                                                                         ║
║     "$env:USERPROFILE\\Desktop\\Antigravity.lnk",                              ║
║     "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\Antigravity\\Antigravity.lnk"  ║
║   ) | ForEach-Object {                                                       ║
║     if (Test-Path $_) {                                                      ║
║       $s = $WshShell.CreateShortcut($_)                                      ║
║       $s.Arguments = "--remote-debugging-port=9222"                          ║
║       $s.Save()                                                              ║
║       Write-Host "Fixed: $_"                                                 ║
║     }                                                                        ║
║   }                                                                          ║
║                                                                              ║
╠══════════════════════════════════════════════════════════════════════════════╣
║                                                                              ║
║   ✅ หลังแก้ไขแล้ว:                                                           ║
║   1. ปิด Antigravity                                                         ║
║   2. เปิดใหม่จาก shortcut ที่แก้ไขแล้ว                                        ║
║   3. คลิก "Auto Accept" ที่ status bar                                       ║
║                                                                              ║
╚══════════════════════════════════════════════════════════════════════════════╝
`;

    const doc = await vscode.workspace.openTextDocument({
        content: content.trim(),
        language: 'plaintext'
    });

    await vscode.window.showTextDocument(doc, {
        viewColumn: vscode.ViewColumn.Active,
        preview: false
    });
}

// ================================
// Main Functions
// ================================
async function loadScript(context: vscode.ExtensionContext): Promise<boolean> {
    try {
        const scriptPath = getScriptPath(context);
        if (!fs.existsSync(scriptPath)) {
            log(`❌ Script not found: ${scriptPath}`);
            vscode.window.showErrorMessage('console-script.js not found in extension folder');
            return false;
        }
        scriptContent = fs.readFileSync(scriptPath, 'utf-8');
        log(`📄 Script loaded (${scriptContent.length} bytes)`);
        return true;
    } catch (error) {
        log(`❌ Failed to load script: ${error}`);
        return false;
    }
}

async function injectScript(): Promise<boolean> {
    if (!cdpConnection || cdpConnection.readyState !== 1) return false;
    try {
        log('💉 Injecting script...');

        // Enable Runtime first
        await sendCDPCommand(cdpConnection, 'Runtime.enable');

        // Fire-and-forget: ส่ง evaluate โดยไม่รอ response
        // เพราะบาง script อาจทำให้ page state เปลี่ยน
        const id = messageId++;
        cdpConnection.send(JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: {
                expression: scriptContent,
                awaitPromise: false,
                returnByValue: false,
            }
        }));

        // Wait a short moment for the command to be sent
        await new Promise(r => setTimeout(r, 500));

        log('✅ Script injected (fire-and-forget)!');
        return true;
    } catch (error) {
        log(`❌ Injection failed: ${error}`);
        return false;
    }
}

async function startAutoAccept(context: vscode.ExtensionContext): Promise<void> {
    log('🎯 Starting Auto Accept...');
    updateStatusBar('connecting');

    if (!await loadScript(context)) {
        updateStatusBar('error');
        return;
    }

    let targets: CDPTarget[];
    try {
        log('📡 Fetching CDP targets from http://127.0.0.1:9222/json...');
        targets = await listCDPTargets();
        log(`📋 Got ${targets.length} targets`);
        targets.forEach((t, i) => log(`  [${i}] type=${t.type}, title=${t.title}`));
    } catch (err) {
        // CDP ไม่พร้อม - แสดง error ใน Output panel
        const errorMsg = err instanceof Error ? err.message : String(err);
        log(`❌ CDP connection failed: ${errorMsg}`);
        log('');
        log('════════════════════════════════════════════════════════════');
        log('⚠️ CDP NOT DETECTED - SETUP REQUIRED');
        log('════════════════════════════════════════════════════════════');
        log('');
        log('วิธีแก้ไข:');
        log('1. คลิกขวาที่ Antigravity shortcut บน Desktop/Start Menu');
        log('2. เลือก Properties');
        log('3. ในช่อง Target เพิ่มต่อท้าย: --remote-debugging-port=9222');
        log('4. ปิด Antigravity แล้วเปิดใหม่');
        log('');
        outputChannel.show(true);
        vscode.window.showErrorMessage(`CDP connection failed: ${errorMsg}. ดู Output panel สำหรับวิธีแก้ไข`);
        updateStatusBar('error');
        return;
    }

    log(`📋 Found ${targets.length} CDP targets`);

    // Enhanced target detection - v41
    let target: CDPTarget | null | undefined = await selectBestTarget(targets);
    if (!target) {
        target =
            targets.find(t => t.title === 'vscode-app') ||
            targets.find(t => t.type === 'page' && t.title?.toLowerCase().includes('vscode') && !t.title.includes('DevTools')) ||
            targets.find(t => t.type === 'iframe' && t.url?.startsWith('vscode-webview://')) ||
            targets.find(t => t.type === 'page' && t.url?.startsWith('vscode-file://') && !t.title.includes('DevTools') && t.title !== 'Launchpad') ||
            targets.find(t => t.type === 'page' && t.title === 'Launchpad') ||
            targets.find(t => t.type === 'page' && !t.url?.startsWith('devtools://'));
    }

    log(`🎯 Selected target: ${target?.title || 'none'} (type: ${target?.type}, url: ${target?.url?.substring(0, 60) || 'no url'})`);

    if (!target?.webSocketDebuggerUrl) {
        log('❌ No valid CDP target found - all targets:');
        targets.forEach((t, i) => log(`  [${i}] type=${t.type}, title="${t.title}", url=${t.url?.substring(0, 80)}`));
        outputChannel.show(true);
        vscode.window.showErrorMessage('No valid CDP target found. ดู Output panel สำหรับรายละเอียด');
        updateStatusBar('error');
        return;
    }

    log(`🎯 Connecting to: ${target.title || target.url}`);

    // Retry logic
    const maxRetries = 2;
    let lastError = '';

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            log(`🔄 Connection attempt ${attempt}/${maxRetries}`);

            cdpConnection = await connectToCDP(target.webSocketDebuggerUrl);

            cdpConnection.on('message', async (data) => {
                try {
                    const msg = JSON.parse(data as string) as CDPMessage;

                    // Handle Page Reload
                    if (msg.method === 'Page.loadEventFired' && isActive) {
                        log('📄 Page reloaded, re-injecting...');
                        await new Promise(r => setTimeout(r, 500)); // Wait for page to stabilize
                        await injectScript();
                        await enableCdpClickMode();
                        startCdpClickLoop();
                    }

                    // Handle Console Logs - v40
                    if (msg.method === 'Runtime.consoleAPICalled') {
                        const params = msg.params as any;
                        if (params && params.args && params.args.length > 0) {
                            const text = params.args.map((a: any) => a.value || a.description || '').join(' ');
                            // Capture both AA39 and AA40 logs
                            if (text.includes('[AA40]') || text.includes('[AA39]')) {
                                log(`🖥️ ${text}`);
                            }
                        }
                    }
                } catch { }
            });

            await sendCDPCommand(cdpConnection, 'Page.enable');
            await sendCDPCommand(cdpConnection, 'Runtime.enable'); // Ensure Runtime is enabled for console logs

            // Small delay before injection to let connection stabilize
            await new Promise(r => setTimeout(r, 200));

            if (await injectScript()) {
                await enableCdpClickMode();
                startCdpClickLoop();
                isActive = true;
                updateStatusBar('on');
                vscode.window.showInformationMessage('✅ Auto Accept: ON');
                return; // Success!
            } else {
                lastError = 'Script injection failed';
                if (cdpConnection) cdpConnection.close();
            }
        } catch (error) {
            lastError = error instanceof Error ? error.message : String(error);
            log(`❌ Attempt ${attempt} failed: ${lastError}`);
            if (cdpConnection) {
                cdpConnection.close();
                cdpConnection = null;
            }

            // Wait before retry
            if (attempt < maxRetries) {
                log(`⏳ Waiting 1s before retry...`);
                await new Promise(r => setTimeout(r, 1000));
            }
        }
    }

    // All retries failed
    log(`❌ All ${maxRetries} attempts failed: ${lastError}`);
    outputChannel.show(true);
    vscode.window.showErrorMessage(`Connection failed after ${maxRetries} attempts: ${lastError}`);
    updateStatusBar('error');
}

async function stopAutoAccept(): Promise<void> {
    log('⏹️ Stopping Auto Accept...');
    if (cdpConnection) {
        try {
            stopCdpClickLoop();
            await disableCdpClickMode();
            await sendCDPCommand(cdpConnection, 'Runtime.evaluate', {
                expression: `if (window.__AUTO_ACCEPT_V40__?.stop) window.__AUTO_ACCEPT_V40__.stop(); else if (window.__AA40_STOP__) window.__AA40_STOP__();`,
            });
        } catch { }
        cdpConnection.close();
        cdpConnection = null;
    }
    isActive = false;
    updateStatusBar('off');
    vscode.window.showInformationMessage('⏹️ Auto Accept: OFF');
}

// ================================
// Status Bar
// ================================
function updateStatusBar(status?: 'connecting' | 'on' | 'off' | 'error'): void {
    if (!statusBarItem) return;
    const actualStatus = status || (isActive ? 'on' : 'off');

    switch (actualStatus) {
        case 'connecting':
            statusBarItem.text = '$(sync~spin) Auto Accept';
            statusBarItem.tooltip = 'Connecting...';
            statusBarItem.backgroundColor = undefined;
            break;
        case 'on':
            statusBarItem.text = '$(check) Auto Accept: ON';
            statusBarItem.tooltip = 'Click to open settings';
            statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            break;
        case 'error':
            statusBarItem.text = '$(error) Auto Accept';
            statusBarItem.tooltip = 'Error - Click to retry';
            statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
            break;
        default:
            statusBarItem.text = '$(circle-slash) Auto Accept: OFF';
            statusBarItem.tooltip = 'Click to START';
            statusBarItem.backgroundColor = undefined;
    }
}

// ================================
// Subscription Page (Webview)
// ================================
function getWebviewContent(): string {
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            background: linear-gradient(180deg, #0f0f15 0%, #1a1a25 100%);
            color: #fff;
            min-height: 100vh;
            padding: 40px 24px;
            overflow-x: hidden;
        }
        
        .container {
            max-width: 420px;
            margin: 0 auto;
            animation: fadeIn 0.5s ease-out;
        }
        
        @keyframes fadeIn {
            from { opacity: 0; transform: translateY(15px); }
            to { opacity: 1; transform: translateY(0); }
        }
        
        @keyframes float {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-8px); }
        }
        
        @keyframes shimmer {
            0% { background-position: -200% 0; }
            100% { background-position: 200% 0; }
        }
        
        @keyframes glow {
            0%, 100% { box-shadow: 0 0 20px rgba(139, 92, 246, 0.3); }
            50% { box-shadow: 0 0 40px rgba(139, 92, 246, 0.5); }
        }
        
        .header {
            text-align: center;
            margin-bottom: 32px;
        }
        
        .logo {
            width: 72px;
            height: 72px;
            background: linear-gradient(135deg, #8b5cf6 0%, #3b82f6 100%);
            border-radius: 20px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 36px;
            margin: 0 auto 16px;
            animation: float 4s ease-in-out infinite;
            box-shadow: 0 16px 40px rgba(139, 92, 246, 0.35);
        }
        
        .header h1 {
            font-size: 26px;
            font-weight: 700;
            letter-spacing: -0.3px;
            margin-bottom: 6px;
        }
        
        .header p {
            color: rgba(255,255,255,0.5);
            font-size: 14px;
        }
        
        .status-pill {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            padding: 6px 14px;
            background: rgba(34, 197, 94, 0.12);
            border: 1px solid rgba(34, 197, 94, 0.25);
            border-radius: 50px;
            font-size: 12px;
            font-weight: 500;
            color: #22c55e;
            margin-top: 12px;
        }
        
        .status-dot {
            width: 7px;
            height: 7px;
            background: #22c55e;
            border-radius: 50%;
            animation: pulse 2s infinite;
        }
        
        @keyframes pulse {
            0%, 100% { opacity: 1; }
            50% { opacity: 0.4; }
        }
        
        .card {
            background: rgba(255,255,255,0.03);
            border: 1px solid rgba(255,255,255,0.08);
            border-radius: 20px;
            padding: 28px;
            margin-bottom: 20px;
            backdrop-filter: blur(10px);
            animation: fadeIn 0.5s ease-out 0.1s both;
            position: relative;
            overflow: hidden;
        }
        
        .card::before {
            content: '';
            position: absolute;
            top: 0;
            left: 0;
            right: 0;
            height: 1px;
            background: linear-gradient(90deg, transparent, rgba(139, 92, 246, 0.4), transparent);
        }
        
        .trial-badge {
            display: inline-block;
            padding: 6px 14px;
            background: linear-gradient(135deg, #8b5cf6, #3b82f6);
            border-radius: 50px;
            font-size: 11px;
            font-weight: 600;
            text-transform: uppercase;
            letter-spacing: 0.3px;
            margin-bottom: 16px;
            background-size: 200% 100%;
            animation: shimmer 2.5s linear infinite;
        }
        
        .price-section {
            text-align: center;
            margin-bottom: 20px;
        }
        
        .price {
            font-size: 48px;
            font-weight: 700;
            letter-spacing: -2px;
        }
        
        .price span {
            font-size: 16px;
            font-weight: 400;
            color: rgba(255,255,255,0.5);
        }
        
        .price-note {
            color: rgba(255,255,255,0.5);
            font-size: 12px;
            margin-top: 8px;
        }
        
        .features {
            list-style: none;
            margin: 20px 0;
        }
        
        .features li {
            display: flex;
            align-items: center;
            gap: 10px;
            padding: 10px 0;
            font-size: 13px;
            color: rgba(255,255,255,0.85);
            border-bottom: 1px solid rgba(255,255,255,0.05);
            transition: all 0.2s;
        }
        
        .features li:last-child {
            border-bottom: none;
        }
        
        .features li:hover {
            padding-left: 6px;
            color: #fff;
        }
        
        .check {
            width: 18px;
            height: 18px;
            background: linear-gradient(135deg, #22c55e, #16a34a);
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 10px;
            flex-shrink: 0;
        }
        
        .btn-primary {
            width: 100%;
            padding: 14px;
            background: linear-gradient(135deg, #8b5cf6, #3b82f6);
            border: none;
            border-radius: 12px;
            color: #fff;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.3s;
            position: relative;
            overflow: hidden;
            animation: glow 3s infinite;
        }
        
        .btn-primary:hover {
            transform: translateY(-2px);
            box-shadow: 0 12px 35px rgba(139, 92, 246, 0.4);
        }
        
        .btn-primary::after {
            content: '';
            position: absolute;
            top: 0;
            left: -100%;
            width: 100%;
            height: 100%;
            background: linear-gradient(90deg, transparent, rgba(255,255,255,0.15), transparent);
            transition: left 0.4s;
        }
        
        .btn-primary:hover::after {
            left: 100%;
        }
        
        .disclaimer {
            text-align: center;
            color: rgba(255,255,255,0.4);
            font-size: 11px;
            margin-top: 12px;
        }
        
        .btns {
            display: flex;
            gap: 10px;
            animation: fadeIn 0.5s ease-out 0.2s both;
        }
        
        .btn-secondary {
            flex: 1;
            padding: 12px;
            background: rgba(255,255,255,0.04);
            border: 1px solid rgba(255,255,255,0.08);
            border-radius: 10px;
            color: rgba(255,255,255,0.8);
            font-size: 13px;
            cursor: pointer;
            transition: all 0.2s;
        }
        
        .btn-secondary:hover {
            background: rgba(255,255,255,0.08);
            color: #fff;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <div class="logo">🤖</div>
            <h1>Auto Accept Pro</h1>
            <p>Automate your workflow</p>
            <div class="status-pill">
                <span class="status-dot"></span>
                Active
            </div>
        </div>
        
        <div class="card">
            <div class="trial-badge">🎁 7-Day Free Trial</div>
            
            <div class="price-section">
                <div class="price">$2.99<span>/mo</span></div>
                <div class="price-note">💳 Card required • Cancel anytime</div>
            </div>
            
            <button class="btn-primary" onclick="subscribe()">
                🚀 Start Free Trial
            </button>
            
            <p class="disclaimer">No charge during trial period</p>
        </div>
        
        <div class="btns">
            <button class="btn-secondary" onclick="showLogs()" style="width:100%">📋 View Logs</button>
        </div>
    </div>
    
    <script>
        const vscode = acquireVsCodeApi();
        function toggleAutoAccept() { vscode.postMessage({ command: 'toggle' }); }
        function showLogs() { vscode.postMessage({ command: 'showLogs' }); }
        function subscribe() { vscode.postMessage({ command: 'subscribe' }); }
    </script>
</body>
</html>`;
}

let settingsPanel: vscode.WebviewPanel | undefined;
let settingsStatusBarItem: vscode.StatusBarItem;

async function showSubscriptionPage(): Promise<void> {
    if (settingsPanel) {
        settingsPanel.reveal();
        return;
    }

    settingsPanel = vscode.window.createWebviewPanel(
        'autoAcceptSettings',
        '⚙️ Auto Accept Settings',
        vscode.ViewColumn.Active,
        {
            enableScripts: true,
            retainContextWhenHidden: true
        }
    );

    settingsPanel.webview.html = getWebviewContent();

    settingsPanel.webview.onDidReceiveMessage(async (message) => {
        switch (message.command) {
            case 'toggle':
                if (isActive) {
                    await stopAutoAccept();
                    settingsPanel?.webview.postMessage({ type: 'updateStatus', active: false });
                }
                break;
            case 'showLogs':
                outputChannel.show();
                break;
            case 'subscribe':
                const email = await vscode.window.showInputBox({
                    prompt: 'Enter your email to start free trial',
                    placeHolder: 'your@email.com',
                    validateInput: (value) => {
                        if (!value || !value.includes('@')) {
                            return 'Please enter a valid email address';
                        }
                        return null;
                    }
                });
                if (email) {
                    try {
                        const response = await fetch('https://auto-accept-api.vercel.app/api/checkout', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email })
                        });
                        const data = await response.json() as { url?: string };
                        if (data.url) {
                            vscode.env.openExternal(vscode.Uri.parse(data.url));
                        } else {
                            vscode.window.showErrorMessage('Failed to create checkout session');
                        }
                    } catch (error) {
                        vscode.window.showErrorMessage('Network error: ' + error);
                    }
                }
                break;
        }
    });

    settingsPanel.onDidDispose(() => {
        settingsPanel = undefined;
    });
}

// ================================
// Extension Activation
// ================================
export function activate(context: vscode.ExtensionContext): void {
    log('🚀 Auto Accept CDP Extension v1.5.0 activated');

    // Store context globally for license functions
    (global as Record<string, unknown>).extensionContext = context;

    // Log device fingerprint for debugging (only in console, not visible to users)
    const fingerprint = getDeviceFingerprint();
    log(`🔐 Device fingerprint: ${fingerprint.substring(0, 8)}...`);

    // Check if this is owner machine
    if (isOwnerMachine()) {
        log('🔑 Owner machine detected - unlimited access granted');
    }

    // Main Status Bar - คลิกเพื่อ Toggle ON/OFF
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 101);
    statusBarItem.command = 'autoAccept.toggle';
    updateStatusBar('off');
    statusBarItem.show();
    context.subscriptions.push(statusBarItem);

    // Settings icon (⚙️) - คลิกเพื่อเปิด Settings/Subscription page
    settingsStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    settingsStatusBarItem.text = '$(gear)';
    settingsStatusBarItem.tooltip = 'Auto Accept Settings';
    settingsStatusBarItem.command = 'autoAccept.openSettings';
    settingsStatusBarItem.show();
    context.subscriptions.push(settingsStatusBarItem);

    // Toggle command - กด ON/OFF
    context.subscriptions.push(
        vscode.commands.registerCommand('autoAccept.toggle', async () => {
            if (isActive) {
                await stopAutoAccept();
            } else {
                // Check license before starting
                const licenseResult = await verifyLicense(context);
                if (licenseResult.valid) {
                    log(`✅ License valid: ${licenseResult.message}`);
                    await startAutoAccept(context);
                } else {
                    log(`❌ License invalid: ${licenseResult.message}`);
                    vscode.window.showWarningMessage(
                        `Auto Accept: ${licenseResult.message}`,
                        'Start Free Trial',
                        'Enter License Key'
                    ).then(async (selection) => {
                        if (selection === 'Start Free Trial') {
                            vscode.commands.executeCommand('autoAccept.openSettings');
                        } else if (selection === 'Enter License Key') {
                            const email = await vscode.window.showInputBox({
                                prompt: 'Enter your registered email',
                                placeHolder: 'your@email.com'
                            });
                            if (email) {
                                const licenseKey = await vscode.window.showInputBox({
                                    prompt: 'Enter your license key',
                                    placeHolder: 'XXXX-XXXX-XXXX-XXXX'
                                });
                                if (licenseKey) {
                                    await context.globalState.update('autoAccept.email', email);
                                    await context.globalState.update('autoAccept.licenseKey', licenseKey);
                                    vscode.window.showInformationMessage('License saved! Try turning ON again.');
                                }
                            }
                        }
                    });
                }
            }
        })
    );

    // Settings command - เปิด Webview
    context.subscriptions.push(
        vscode.commands.registerCommand('autoAccept.openSettings', async () => {
            await showSubscriptionPage();
        })
    );

    // Stop command
    context.subscriptions.push(
        vscode.commands.registerCommand('autoAccept.stop', async () => {
            await stopAutoAccept();
        })
    );

    // Legacy command for backward compatibility
    context.subscriptions.push(
        vscode.commands.registerCommand('autoAccept.statusBarClick', async () => {
            if (isActive) {
                await stopAutoAccept();
            } else {
                await startAutoAccept(context);
            }
        })
    );
    // Enter License Key command
    context.subscriptions.push(
        vscode.commands.registerCommand('autoAccept.enterLicenseKey', async () => {
            const email = await vscode.window.showInputBox({
                prompt: 'Enter your registered email',
                placeHolder: 'your@email.com',
                validateInput: (value) => {
                    if (!value || !value.includes('@')) {
                        return 'Please enter a valid email address';
                    }
                    return null;
                }
            });

            if (email) {
                const licenseKey = await vscode.window.showInputBox({
                    prompt: 'Enter your license key',
                    placeHolder: 'XXXX-XXXX-XXXX-XXXX'
                });

                if (licenseKey) {
                    await context.globalState.update('autoAccept.email', email);
                    await context.globalState.update('autoAccept.licenseKey', licenseKey);
                    vscode.window.showInformationMessage('✅ License saved! You can now turn ON Auto Accept.');
                    log(`License saved for: ${email}`);
                }
            }
        })
    );

    log('✅ Ready! Click status bar to toggle, ⚙️ for settings.');
}

export function deactivate(): void {
    if (cdpConnection) cdpConnection.close();
    if (settingsPanel) settingsPanel.dispose();
}
