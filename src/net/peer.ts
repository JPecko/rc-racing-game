import type { DataConnection, Peer as PeerType } from 'peerjs';
import type { HostRoom, Link } from './link';

/**
 * Ligação direta entre os dois browsers (WebRTC), pelo PeerJS. Para se
 * encontrarem usam o servidor público de sinalização do PeerJS (só troca os
 * dados para abrir a ligação); depois as mensagens vão de browser para
 * browser. A biblioteca só se carrega quando se abre uma sala.
 */

/** prefixo dos ids no servidor do PeerJS (partilhado por toda a gente) */
const PREFIX = 'velox-kart-rc-';
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export function newRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function isRoomCode(s: string): boolean {
  return /^[a-z0-9]{4,16}$/.test(s);
}

const loadPeer = async () => (await import('peerjs')).Peer;

const ERRORS: Record<string, string> = {
  'browser-incompatible': 'Este browser não suporta ligações diretas (WebRTC).',
  network: 'Sem ligação ao serviço de salas. Há internet?',
  'server-error': 'O serviço de salas não respondeu. Tenta daqui a pouco.',
  'socket-error': 'Sem ligação ao serviço de salas. Há internet?',
  'socket-closed': 'A ligação ao serviço de salas fechou.',
  'unavailable-id': 'Esse código de sala já está em uso. Cria outra.',
  'peer-unavailable': 'Sala não encontrada: o link está certo e o anfitrião ainda tem o jogo aberto?',
  webrtc: 'Não foi possível ligar diretamente os dois browsers (rede a bloquear?).',
};
const errorText = (err: unknown) => ERRORS[(err as { type?: string })?.type ?? ''] ?? `Erro de ligação: ${String((err as Error)?.message ?? err)}`;

function connLink(conn: DataConnection, peer: PeerType, ownsPeer: boolean): Link {
  let closed = false;
  const link: Link = {
    onMessage: () => {},
    onClose: () => {},
    send(msg) {
      if (!closed && conn.open) conn.send(msg);
    },
    close() {
      if (closed) return;
      closed = true;
      conn.close();
      if (ownsPeer) peer.destroy();
    },
  };
  conn.on('data', (d) => !closed && link.onMessage(d));
  const lost = () => {
    if (closed) return;
    closed = true;
    if (ownsPeer) peer.destroy();
    link.onClose();
  };
  conn.on('close', lost);
  conn.on('error', lost);
  // o PeerJS não avisa sempre quando o outro browser fecha: o estado do canal WebRTC sim
  conn.on('iceStateChanged', (s) => (s === 'failed' || s === 'closed') && lost());
  return link;
}

/** abre uma sala e espera pelo convidado */
export async function peerHost(code: string): Promise<HostRoom> {
  const Peer = await loadPeer();
  return new Promise((resolve, reject) => {
    const peer = new Peer(PREFIX + code, { debug: 0 });
    let opened = false;
    let guest: DataConnection | null = null;
    const room: HostRoom = {
      code,
      onGuest: () => {},
      onError: () => {},
      close: () => peer.destroy(),
    };
    peer.on('open', () => {
      opened = true;
      resolve(room);
    });
    peer.on('connection', (conn) => {
      // só um convidado por sala
      if (guest) {
        conn.on('open', () => conn.close());
        return;
      }
      guest = conn;
      conn.on('open', () => {
        // a sala já não precisa do servidor de sinalização
        peer.disconnect();
        room.onGuest(connLink(conn, peer, true));
      });
    });
    peer.on('error', (err) => {
      if (!opened) {
        peer.destroy();
        reject(new Error(errorText(err)));
      } else if (!guest) room.onError(errorText(err));
    });
  });
}

/** liga à sala `code` */
export async function peerJoin(code: string, timeoutMs = 15000): Promise<Link> {
  const Peer = await loadPeer();
  return new Promise((resolve, reject) => {
    const peer = new Peer({ debug: 0 });
    let done = false;
    const fail = (msg: string) => {
      if (done) return;
      done = true;
      peer.destroy();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail('A ligação demorou demasiado. O anfitrião ainda tem o jogo aberto?'), timeoutMs);
    peer.on('open', () => {
      const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        peer.disconnect();
        resolve(connLink(conn, peer, true));
      });
      conn.on('error', (err) => fail(errorText(err)));
    });
    peer.on('error', (err) => fail(errorText(err)));
  });
}
