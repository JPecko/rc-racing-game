/**
 * Canal de mensagens entre os dois browsers (ordenado e fiável). A
 * implementação a sério é WebRTC (peer.ts); para testes há um par em memória
 * e um canal entre separadores do mesmo browser (BroadcastChannel).
 */
export interface Link {
  send(msg: unknown): void;
  /** mensagens recebidas (já desserializadas, ainda por validar) */
  onMessage: (msg: unknown) => void;
  /** a ligação caiu ou o outro lado fechou */
  onClose: () => void;
  close(): void;
}

/** sala à espera de um convidado */
export interface HostRoom {
  /** código da sala (vai no link) */
  code: string;
  /** chamado quando o convidado liga (um só; os seguintes são recusados) */
  onGuest: (link: Link) => void;
  /** erro do serviço de ligação (ex.: sem internet) */
  onError: (message: string) => void;
  close(): void;
}

/** dois Links ligados um ao outro, no mesmo processo (testes em Node) */
export function memoryPair(): [Link, Link] {
  const make = (): Link & { peer?: Link; closed: boolean } => ({
    closed: false,
    onMessage: () => {},
    onClose: () => {},
    send(msg) {
      const peer = this.peer as (Link & { closed: boolean }) | undefined;
      if (this.closed || !peer || peer.closed) return;
      // como numa rede: cópia (JSON) e entrega mais tarde
      const copy = JSON.parse(JSON.stringify(msg));
      queueMicrotask(() => !peer.closed && peer.onMessage(copy));
    },
    close() {
      if (this.closed) return;
      this.closed = true;
      const peer = this.peer as (Link & { closed: boolean }) | undefined;
      queueMicrotask(() => peer && !peer.closed && peer.onClose());
    },
  });
  const a = make();
  const b = make();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

/**
 * Sala entre separadores do mesmo browser (`?net=local`): para experimentar
 * sem internet e para os testes ponta-a-ponta no Chrome sem rede.
 */
export function localHost(code: string): HostRoom {
  const ch = new BroadcastChannel(`velox-sala-${code}`);
  let taken = false;
  const room: HostRoom = {
    code,
    onGuest: () => {},
    onError: () => {},
    close: () => ch.close(),
  };
  ch.onmessage = (e) => {
    const d = e.data as { k: string };
    if (d.k !== 'join' || taken) return;
    taken = true;
    ch.postMessage({ k: 'welcome' });
    room.onGuest(channelLink(ch, 'h'));
  };
  return room;
}

export function localJoin(code: string): Promise<Link> {
  const ch = new BroadcastChannel(`velox-sala-${code}`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ch.close();
      reject(new Error('Sala não encontrada (o anfitrião tem de ter o separador aberto).'));
    }, 4000);
    ch.onmessage = (e) => {
      if ((e.data as { k: string }).k !== 'welcome') return;
      clearTimeout(timer);
      resolve(channelLink(ch, 'g'));
    };
    ch.postMessage({ k: 'join' });
  });
}

function channelLink(ch: BroadcastChannel, me: 'h' | 'g'): Link {
  let closed = false;
  const link: Link = {
    onMessage: () => {},
    onClose: () => {},
    send(msg) {
      if (!closed) ch.postMessage({ k: 'msg', from: me, msg });
    },
    close() {
      if (closed) return;
      closed = true;
      ch.postMessage({ k: 'close', from: me });
      ch.close();
    },
  };
  ch.onmessage = (e) => {
    const d = e.data as { k: string; from: string; msg?: unknown };
    if (closed || d.from === me) return;
    if (d.k === 'msg') link.onMessage(d.msg);
    else if (d.k === 'close') {
      closed = true;
      ch.close();
      link.onClose();
    }
  };
  addEventListener('pagehide', () => link.close());
  return link;
}
