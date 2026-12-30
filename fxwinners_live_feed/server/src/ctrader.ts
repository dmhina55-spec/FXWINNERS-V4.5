import WebSocket from 'ws';

export const T = { HEARTBEAT: 51, ERR: 50, APP_AUTH: 2100, ACC_AUTH: 2102, SYMBOLS: 2114, SYMBOL_BY_ID: 2116,
  SUB: 2127, UNSUB: 2129, SPOT: 2131, TRENDBARS: 2137, OA_ERR: 2142, TOKEN_INVALID: 2147, ACC_DISCONNECT: 2164, REFRESH: 2173 };

export class CTrader {
  private ws?: WebSocket;
  private seq = 0;
  private delay = 1000;
  private beat?: NodeJS.Timeout;
  private pending = new Map<string, { ok: (p: any) => void; no: (e: Error) => void; timer: NodeJS.Timeout }>();
  private token = process.env.CTRADER_ACCESS_TOKEN!;
  private refresh = process.env.CTRADER_REFRESH_TOKEN;
  readonly account = Number(process.env.CTRADER_ACCOUNT_ID);
  ready = false;
  onReady: () => Promise<void> = async () => {};
  onSpot: (p: any) => void = () => {};

  connect() {
    const host = process.env.CTRADER_ENV === 'live' ? 'live' : 'demo';
    const ws = (this.ws = new WebSocket(`wss://${host}.ctraderapi.com:5036`));
    ws.on('open', async () => {
      this.beat = setInterval(() => ws.send(JSON.stringify({ payloadType: T.HEARTBEAT, payload: {} })), 10000);
      try {
        await this.auth();
        await this.onReady();
        this.ready = true;
        this.delay = 1000;
        console.log('cTrader ready');
      } catch (e) {
        console.error('cTrader setup failed:', (e as Error).message);
        ws.close();
      }
    });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      const p = m.payload ?? {};
      if (m.payloadType === T.SPOT) return this.onSpot(p);
      if (m.payloadType === T.TOKEN_INVALID || m.payloadType === T.ACC_DISCONNECT) return ws.close();
      const w = m.clientMsgId && this.pending.get(m.clientMsgId);
      if (!w) return;
      clearTimeout(w.timer);
      this.pending.delete(m.clientMsgId);
      if (m.payloadType === T.OA_ERR || m.payloadType === T.ERR) w.no(new Error(`${p.errorCode}: ${p.description ?? ''}`));
      else w.ok(p);
    });
    ws.on('error', (e) => console.error('cTrader socket:', e.message));
    ws.on('close', () => {
      this.ready = false;
      clearInterval(this.beat);
      this.pending.forEach((w) => { clearTimeout(w.timer); w.no(new Error('Disconnected')); });
      this.pending.clear();
      setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 2, 30000);
    });
  }

  private async auth() {
    await this.send(T.APP_AUTH, { clientId: process.env.CTRADER_CLIENT_ID, clientSecret: process.env.CTRADER_CLIENT_SECRET });
    const login = () => this.send(T.ACC_AUTH, { ctidTraderAccountId: this.account, accessToken: this.token });
    try { await login(); }
    catch (e) {
      if (!this.refresh || !/TOKEN/.test((e as Error).message)) throw e;
      const r = await this.send(T.REFRESH, { refreshToken: this.refresh });
      this.token = r.accessToken;
      this.refresh = r.refreshToken;
      console.warn('Token refreshed in memory. Update the CTRADER tokens in your host settings.');
      await login();
    }
  }

  send(payloadType: number, payload: object): Promise<any> {
    return new Promise((ok, no) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return no(new Error('Not connected'));
      const clientMsgId = String(++this.seq);
      const timer = setTimeout(() => { this.pending.delete(clientMsgId); no(new Error('cTrader timeout')); }, 15000);
      this.pending.set(clientMsgId, { ok, no, timer });
      this.ws.send(JSON.stringify({ clientMsgId, payloadType, payload }));
    });
  }
}
